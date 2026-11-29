#!/usr/bin/env node
/**
 * 把 dist/ 部署到 EdgeOne Pages（Upload 类型项目）。
 *
 * 用 Pages API（pages-api.edgeone.ai/v1），认证只需一个 Bearer Token，
 * 不涉及腾讯云 TC3 签名。流程与官方 eo-deploy 工具包一致：
 *
 *   1. DescribePagesProjects      校验项目存在且 Provider == Upload
 *   2. 把 dist/ 打成 artifact.zip（内存中，不落盘）
 *   3. DescribePagesCosTempToken  拿临时 COS 凭证与 TargetPath
 *   4. PUT 到 COS                  COS 签名 v5（HMAC-SHA1，Content-MD5）
 *   5. CreatePagesDeployment      DistType=Zip，via Upload
 *   6. DescribePagesDeployments   每 5 秒轮询，最长 10 分钟
 *
 * 环境变量：
 *   EO_API_TOKEN    EdgeOne Pages API Token（必填）
 *   EO_PROJECT_ID   项目 ID（必填），形如 pages-xxxx
 *   EO_REGION       global（默认）| china
 *   EO_ENV          Production（默认）| Preview
 *   EO_DIST_DIR     产物目录，默认 dist
 *   EO_CONFIRM_DEPLOY  生产环境必须设为 1，防止误操作
 *   EO_DRY_RUN=1    只打印将执行的动作
 *
 * 安全约定：
 *   - Token 只从环境变量读，绝不写文件
 *   - CreatePagesDeployment 不自动重试：超时可能已创建成功
 *   - 错误信息中的 Token 替换为 [REDACTED]
 */

import { createHash, createHmac } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, posix, sep } from 'node:path';
import { deflateRawSync } from 'node:zlib';

const HOSTS = {
  global: 'pages-api.edgeone.ai',
  china: 'pages-api.cloud.tencent.com',
};
const COS_HOST_SUFFIX = '.cos.accelerate.myqcloud.com';
const POLL_INTERVAL_MS = 5_000;
const POLL_TIMEOUT_MS = 600_000;

const env = process.env;
const TOKEN = env.EO_API_TOKEN || '';
const REGION = env.EO_REGION === 'china' ? 'china' : 'global';
const PROJECT_ID = env.EO_PROJECT_ID || '';
const TARGET_ENV = env.EO_ENV === 'Preview' ? 'Preview' : 'Production';
const DIST_DIR = env.EO_DIST_DIR || 'dist';
const DRY_RUN = env.EO_DRY_RUN === '1';

/* ── 基础工具 ─────────────────────────────────────────────── */

const redact = (text) => (TOKEN ? String(text).replaceAll(TOKEN, '[REDACTED]') : String(text));

function fail(message) {
  throw new Error(redact(message));
}

/* ── Pages API ────────────────────────────────────────────── */

/**
 * 调一次 Pages API。返回 Data.Response 内层。
 * 该接口用 `Code === 0` 表示成功，与腾讯云标准的 Error 结构不同。
 */
async function api(action, fields = {}) {
  if (!TOKEN) fail('缺少环境变量 EO_API_TOKEN');

  const body = JSON.stringify({ Action: action, ...fields });

  if (DRY_RUN) {
    console.log(`[dry-run] ${action} ${body}`);
    return {};
  }

  const response = await fetch(`https://${HOSTS[REGION]}/v1`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body,
  });

  const text = await response.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail(`${action} 返回非 JSON（HTTP ${response.status}）：${text.slice(0, 300)}`);
  }

  if (parsed.Code !== 0 && parsed.Code !== '0') {
    fail(`${action} 失败：code ${parsed.Code} — ${parsed.Message || 'unknown error'}`);
  }
  const inner = parsed.Data?.Response ?? {};
  if (inner.Error) {
    fail(`${action} 失败：${inner.Error.Code}`);
  }
  return inner;
}

/* ── COS 签名 v5 ──────────────────────────────────────────── */

/**
 * COS XML API 签名 v5（HMAC-SHA1）。
 * 注意 python 版把 host 也做了 quote，这里保持一致。
 */
function cosAuthorization({ secretId, secretKey, host, path, timestamp }) {
  const keyTime = `${timestamp - 60};${timestamp + 1800}`;
  const signKey = createHmac('sha1', secretKey).update(keyTime, 'utf8').digest('hex');
  const quotedHost = encodeURIComponent(host).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const canonical = `put\n${path}\n\nhost=${quotedHost}\n`;
  const canonicalHash = createHash('sha1').update(canonical, 'utf8').digest('hex');
  const stringToSign = `sha1\n${keyTime}\n${canonicalHash}\n`;
  const signature = createHmac('sha1', signKey).update(stringToSign, 'utf8').digest('hex');
  return (
    `q-sign-algorithm=sha1&q-ak=${secretId}&q-sign-time=${keyTime}` +
    `&q-key-time=${keyTime}&q-header-list=host&q-url-param-list=&q-signature=${signature}`
  );
}

async function uploadArtifact(credential, archive) {
  // dry-run 时尚未真正申请凭证，跳过校验直接返回占位 key
  if (DRY_RUN) {
    console.log(`[dry-run] PUT https://<bucket>.cos.accelerate.myqcloud.com/<prefix>/artifact.zip (${archive.length} bytes)`);
    return '<dry-run-prefix>/artifact.zip';
  }

  const bucket = credential?.Bucket ?? '';
  if (!/^[A-Za-z0-9-]+$/.test(bucket)) fail('上传 Bucket 非法');

  const prefix = String(credential?.TargetPath ?? '').replace(/^\/+|\/+$/g, '');
  if (!prefix || prefix.split('/').some((p) => p === '.' || p === '..')) {
    fail('上传路径非法');
  }

  const key = `${prefix}/artifact.zip`;
  const host = bucket + COS_HOST_SUFFIX;
  const path = `/${key}`;
  const creds = credential.Credentials ?? {};

  const authorization = cosAuthorization({
    secretId: creds.TmpSecretId,
    secretKey: creds.TmpSecretKey,
    host,
    path,
    timestamp: Math.floor(Date.now() / 1000),
  });

  const md5 = createHash('md5').update(archive).digest('base64');
  const encodedPath = path.split('/').map(encodeURIComponent).join('/').replace(/^%2F/, '/');

  const response = await fetch(`https://${host}${encodedPath}`, {
    method: 'PUT',
    headers: {
      Host: host,
      Authorization: authorization,
      'x-cos-security-token': creds.Token,
      'Content-Type': 'application/zip',
      'Content-MD5': md5,
    },
    body: archive,
  });

  if (!response.ok) {
    const text = await response.text();
    fail(`上传 COS 失败：HTTP ${response.status} ${text.slice(0, 300)}`);
  }
  return key;
}

/* ── 目录遍历与 zip ───────────────────────────────────────── */

async function walk(dir, base = dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, base, out);
    } else if (entry.isFile()) {
      out.push({ full, rel: relativePosix(base, full) });
    }
  }
  return out;
}

function relativePosix(base, full) {
  return full.slice(base.length + 1).split(sep).join('/');
}

/**
 * 在内存里构造一个最小可用的 ZIP（DEFLATE）。
 * 只支持 store/deflate 与 UTF-8 文件名，够静态站点用；
 * 不引第三方依赖，避免在 CI 里多装包。
 */
function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const compressed = deflateRawSync(data, { level: 9 });
    const useDeflate = compressed.length < data.length;
    const payload = useDeflate ? compressed : data;
    const method = useDeflate ? 8 : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 文件名
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + payload.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, centralBuf, end]);
}

let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of buf) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/* ── 主流程 ───────────────────────────────────────────────── */

async function main() {
  if (!PROJECT_ID) fail('缺少环境变量 EO_PROJECT_ID');
  if (TARGET_ENV === 'Production' && env.EO_CONFIRM_DEPLOY !== '1' && !DRY_RUN) {
    fail('生产部署需显式确认：设置 EO_CONFIRM_DEPLOY=1');
  }

  const distStat = await stat(DIST_DIR).catch(() => null);
  if (!distStat?.isDirectory()) fail(`找不到 ${DIST_DIR}/，请先执行 pnpm build`);

  const files = await walk(DIST_DIR);
  if (files.length === 0) fail(`${DIST_DIR}/ 为空，无需部署`);
  console.log(`产物：${files.length} 个文件，来自 ${DIST_DIR}/`);

  // ① 校验项目
  console.log('\n[1/5] DescribePagesProjects');
  const projects = await api('DescribePagesProjects', {
    Filters: [{ Name: 'ProjectId', Values: [PROJECT_ID] }],
    Offset: 0,
    Limit: 100,
  });
  const project = (projects.Projects ?? []).find((p) => p.ProjectId === PROJECT_ID);
  if (!DRY_RUN) {
    if (!project) fail(`项目 ${PROJECT_ID} 不存在`);
    if (project.Provider !== 'Upload') {
      fail(`项目 ${PROJECT_ID} 不是 Upload 类型（当前 ${project.Provider}），本工具只支持 Upload`);
    }
    console.log(`  项目：${project.Name ?? PROJECT_ID}（${project.Provider}）`);
  }

  // ② 打包
  console.log(`\n[2/5] 打包 ${files.length} 个文件`);
  const entries = [];
  for (const file of files) {
    entries.push({ name: file.rel, data: await readFile(file.full) });
  }
  const archive = buildZip(entries);
  console.log(`  artifact.zip：${archive.length} bytes`);

  // ③ 取临时凭证
  console.log('\n[3/5] DescribePagesCosTempToken');
  const credential = await api('DescribePagesCosTempToken', { ProjectId: PROJECT_ID });
  if (!DRY_RUN) {
    console.log(`  bucket=${credential.Bucket} prefix=${credential.TargetPath}`);
  }

  // ④ 上传
  console.log('\n[4/5] 上传到 COS');
  const key = await uploadArtifact(credential, archive);
  console.log(`  key: ${key}`);

  // ⑤ 建部署（不重试）
  console.log('\n[5/5] CreatePagesDeployment');
  const created = await api('CreatePagesDeployment', {
    ProjectId: PROJECT_ID,
    Env: TARGET_ENV,
    ViaMeta: 'Upload',
    Provider: 'Upload',
    DistType: 'Zip',
    TempBucketPath: key,
  });
  const deploymentId = created.DeploymentId;
  if (DRY_RUN) {
    console.log('  [dry-run] 跳过 DeploymentId 校验');
    console.log('\n[dry-run] 完成，未真正部署');
    return;
  }
  if (!deploymentId) fail('未返回 DeploymentId；请到控制台确认后再重试');
  console.log(`  部署 ID：${deploymentId}`);

  // ⑥ 轮询
  console.log('\n轮询状态（每 5 秒，最长 10 分钟）');
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  let lastStatus = '';

  while (Date.now() < deadline) {
    const result = await api('DescribePagesDeployments', {
      ProjectId: PROJECT_ID,
      DeploymentIds: [deploymentId],
      Offset: 0,
      Limit: 1,
    });
    const deployment = (result.Deployments ?? [])[0];
    const status = deployment?.Status ?? 'Unknown';
    if (status !== lastStatus) {
      console.log(`  ${status}`);
      lastStatus = status;
    }
    if (status === 'Success') {
      const url = deployment?.Url ?? deployment?.PreviewUrl ?? '';
      console.log(`\n✓ 部署成功${url ? `：${url}` : ''}`);
      return;
    }
    if (status === 'Fail' || status === 'Failed') {
      fail('部署失败；请到 EdgeOne 控制台查看部署日志');
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }

  fail(
    `轮询超时。部署 ${deploymentId} 可能仍在进行 —— ` +
      '请先到控制台确认状态，不要立即重新部署，否则会多建一次部署。',
  );
}

main().catch((error) => {
  console.error(`\n✗ ${error.message}`);
  process.exit(1);
});
