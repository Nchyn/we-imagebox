#!/usr/bin/env node
/**
 * 把 public/ps-mirror/ 里的根绝对路径前缀改成 /ps-mirror/…。
 *
 * 背景：gd-offline 的 mirror/ 是当站点根服务的，所以内部引用写成 /editor/…。
 * 放进工具箱后它位于 /ps-mirror/ 之下，这些引用必须整体前移一层，
 * 否则会去请求工具箱自己的 /editor/… 而 404。
 *
 * 只改 4 个静态前缀。像 /api、/ums、/oauth2、/v3 是稿定的后端接口，
 * 离线本来就没有，保持原样（请求会 404，页面按预期降级）。
 *
 * 幂等：已经带 /ps-mirror/ 的不会被重复加前缀。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', 'public', 'ps-mirror');

/** 需要前移的静态前缀 */
const PREFIXES = ['/editor', '/fe-assets', '/st-gdx.dancf.com', '/packages'];

/** 文本里出现这些前缀时才处理，减少无谓写盘 */
const TEXT_EXT = /\.(html|js|mjs|css|json)$/;

/**
 * 构建标识，用于给壳页里的内核 iframe URL 加 cache-bust 参数。
 * 与 vite.config 注入的 VITE_BUILD_ID 取同一来源，保证一次构建内一致。
 */
const BUILD_ID = process.env.GITHUB_SHA?.slice(0, 8) ?? String(Date.now());

function rewrite(text) {
  let out = text;
  for (const prefix of PREFIXES) {
    /*
     * 匹配「前面不是 / 或字母数字」的 prefix，避免把已经带 /ps-mirror 的
     * 再套一层，也避免把 /ps-mirror/editor 里的 /editor 重复处理。
     * 用 /g 全局替换，覆盖字符串字面量与模板串两种写法。
     */
    const re = new RegExp(`(^|[^\\w/.])${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[/"'\`?])`, 'g');
    out = out.replace(re, (_m, lead) => `${lead}/ps-mirror${prefix}`);
  }

  /*
   * iframe 内核页的地址硬编码成 /editor/a93f…（无扩展名）。
   * 原站靠 serve.mjs 的「无扩展名就补 .html」兜底，Vite 静态服务没有这层，
   * 直接 404。这里显式补上扩展名。
   */
  out = out.replace(
    /(\/ps-mirror\/editor\/a93f434b5ef20d2e)(?!\.html)/g,
    '$1.html',
  );

  /*
   * 内核页的 URL 由壳页 JS 拼出来，不带版本。EdgeOne 给它发一年期缓存，
   * 只换壳页版本号不够 —— 内核页仍会命中旧副本（实测：壳页已更新，
   * kernelHasMarker 仍为 false）。
   *
   * 这里给拼接处插入 ?v=<buildId>。壳页里那行的形态是：
   *   i="".concat("/ps-mirror/editor/a93f…html").concat(s)
   * 其中 s 是以 # 开头的 hash。把 query 塞进第一段字符串末尾即可。
   */
  out = out.replace(
    /"\/ps-mirror\/editor\/a93f434b5ef20d2e\.html"/g,
    `"/ps-mirror/editor/a93f434b5ef20d2e.html?v=${BUILD_ID}"`,
  );

  return out;
}

/**
 * 给壳页注入隐藏样式。
 *
 * 只在 ps.html 上调用。之前把它放在通用 rewrite() 里，靠 `includes('</head>')`
 * 判断，结果 pp.js 里生成弹窗的模板字符串 `"<html>\n<head>…</head>"` 也被
 * 命中，补丁被塞进 JS 字符串内部，Photopea 内核直接崩掉、页面白屏。
 */
function patchShell(html) {
  /*
   * 壳页引用的 25 个 JS/CSS 文件名带的是稿定自己的 hash，我们改写内容后
   * hash 并不会变（Vite 不参与 mirror 的构建），于是浏览器一直命中旧副本。
   * 给每个引用追加 ?v=<BUILD_ID>，发版后 URL 变化即可强制刷新。
   */
  let out = html.replace(
    /(\/ps-mirror\/editor\/editor-ps\/prod\/[^"']*?\.(?:js|css))(?=["'])/g,
    `$1?v=${BUILD_ID}`,
  );

  if (out.includes('工具箱嵌入补丁')) return out;
  return out.replace(
    '</head>',
    `<style>
/* 工具箱嵌入补丁：去掉稿定壳页自带的顶部标题栏与底部备案栏。
   两者分别高 64px / 32px，隐藏后 iframe 自动占满整个容器。 */
.main__nav{display:none!important}
.footer{display:none!important}
</style></head>`,
  );
}

/**
 * 给 Photopea 内核页注入欢迎页去标样式。
 *
 * 欢迎页的「稿定 | 在线 PS」大标题与「稿定设计与Photopea联合提供」副标题
 * 不是文字，而是两张 base64 内联 SVG（600×184 与 600×95），由 Photopea
 * 自己的 JS 动态插入。它们和无标题时的拖放区共处一个容器，所以用
 * `div:has(> .dragger-box) > img` 精确命中：只挑「直接子代里有拖放区的那个
 * div」下面的 img，不会误伤工具栏图标。
 *
 * 该容器只在欢迎页出现，打开文件后就没有，选择器天然不会作用于编辑器界面。
 */
function patchKernel(html) {
  // 内核页引用的 pp.js / DBS.js / all.css 同样要加版本号，否则命令区的
  // 脚本仍是旧缓存（那批文件名也是稿定自己的 hash）。
  let out = html.replace(
    /((?:src|href)="[^"]*\/code\/[^"]*?\.(?:js|css))(?:[?#][^"]*)?(?=")/g,
    `$1?v=${BUILD_ID}`,
  );
  out = out.replace(
    /((?:src|href)="[^"]*\/style\/[^"]*?\.css)(?:[?#][^"]*)?(?=")/g,
    `$1?v=${BUILD_ID}`,
  );

  if (out.includes('内核去标补丁')) return out;
  return out.replace(
    '</head>',
    `<style>
/* 内核去标补丁：隐藏欢迎页的两张标题图（大标题 + 副标题），保留拖放区。 */
div:has(> .dragger-box) > img{display:none!important}
</style></head>`,
  );
}

let scanned = 0;
let changed = 0;
const touched = [];

function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      walk(full);
      continue;
    }
    if (!TEXT_EXT.test(name)) continue;
    scanned += 1;
    const before = fs.readFileSync(full, 'utf8');
    let after = rewrite(before);
    // 只给这两个 HTML 注入样式，别碰 JS/CSS（否则会改坏 pp.js 里的模板字符串）
    if (name === 'ps.html') after = patchShell(after);
    if (name === 'a93f434b5ef20d2e.html') after = patchKernel(after);
    if (after !== before) {
      fs.writeFileSync(full, after);
      changed += 1;
      touched.push(path.relative(ROOT, full));
    }
  }
}

if (!fs.existsSync(ROOT)) {
  console.error(`找不到 ${ROOT}，请先把 gd-offline/mirror 复制到 public/ps-mirror`);
  process.exit(1);
}

walk(ROOT);
console.log(`扫描 ${scanned} 个文本文件，改写 ${changed} 个`);
for (const f of touched) console.log(`  ${f}`);

// 自检：改写后不应再有不带 /ps-mirror 的裸前缀引用
const leaks = [];
function verify(dir) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      verify(full);
      continue;
    }
    if (!TEXT_EXT.test(name)) continue;
    const text = fs.readFileSync(full, 'utf8');
    for (const prefix of PREFIXES) {
      const re = new RegExp(`(^|[^\\w/.])(?:/ps-mirror)?${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[/"'\`?])`, 'g');
      let m;
      while ((m = re.exec(text))) {
        // 命中但没有 /ps-mirror 才算泄漏
        const slice = text.slice(m.index, m.index + m[0].length + 40);
        if (!slice.includes('/ps-mirror')) {
          leaks.push(`${path.relative(ROOT, full)}: ${slice.slice(0, 60)}`);
        }
      }
    }
  }
}
verify(ROOT);

if (leaks.length) {
  console.warn(`\n仍有 ${leaks.length} 处未前缀化：`);
  for (const l of leaks.slice(0, 10)) console.warn(`  ${l}`);
  process.exit(1);
}
console.log('\n自检通过：所有静态前缀已前移');
