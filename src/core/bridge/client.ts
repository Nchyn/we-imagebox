/**
 * 本地剪贴板桥客户端。
 * 服务契约（Rust 客户端 v4+）：127.0.0.1:48731–48735
 *   POST /api/health      → { service, version, ... }
 *   POST /api/archives    → { fileId, name, bytes }
 *   POST /api/clipboard/file  body { fileId }
 * 未检测到服务时全部静默降级。
 */

export const BRIDGE_SERVICE = 'local-jpeg-clipboard';
export const BRIDGE_MIN_VERSION = 4;
export const BRIDGE_PORTS = [48731, 48732, 48733, 48734, 48735] as const;
export const ARCHIVE_MAX_BYTES = 250_000_000;

export interface BridgeHealth {
  service: string;
  version: number;
  archiveSupport?: boolean;
}

export interface BridgeConnection {
  baseUrl: string;
  health: BridgeHealth;
}

export interface UploadedArchive {
  fileId: string;
  name: string;
  bytes: number;
}

async function requestJson<T>(url: string, init: RequestInit = {}, timeoutMs = 3500): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit',
      mode: 'cors',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function probe(baseUrl: string): Promise<BridgeHealth | null> {
  try {
    const health = await requestJson<BridgeHealth>(`${baseUrl}/api/health`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (health.service !== BRIDGE_SERVICE) return null;
    if (!Number.isFinite(health.version) || health.version < BRIDGE_MIN_VERSION) return null;
    return health;
  } catch {
    return null;
  }
}

/** 并行探测全部端口，返回第一个可用的连接。 */
export async function detectBridge(preferred?: string): Promise<BridgeConnection | null> {
  if (preferred) {
    const normalized = normalizeBaseUrl(preferred);
    if (normalized) {
      const health = await probe(normalized);
      if (health) return { baseUrl: normalized, health };
    }
  }

  const results = await Promise.all(
    BRIDGE_PORTS.map(async (port) => {
      const baseUrl = `http://127.0.0.1:${port}`;
      const health = await probe(baseUrl);
      return health ? { baseUrl, health } : null;
    }),
  );

  return results.find((item): item is BridgeConnection => item !== null) ?? null;
}

export function normalizeBaseUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return null;
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

/**
 * 上传 ZIP 并放到文件剪贴板。返回上传结果。
 *
 * 同 sendFileToClipboard：v4 客户端的预检不放行 X-Archive-Name，
 * 带名上传会失败，这里退回不带该头的请求（服务端自行为 zip 命名）。
 */
export async function sendArchiveToClipboard(
  connection: BridgeConnection,
  blob: Blob,
  fileName: string,
): Promise<UploadedArchive> {
  if (blob.size > ARCHIVE_MAX_BYTES) {
    throw new Error('ZIP 超过 250MB，本地服务无法接收，请分批导出。');
  }

  const post = (extraHeaders: Record<string, string>) =>
    requestJson<UploadedArchive>(
      `${connection.baseUrl}/api/archives`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip', ...extraHeaders },
        body: blob,
      },
      60_000,
    );

  let uploaded: UploadedArchive;
  try {
    uploaded = await post({ 'X-Archive-Name': encodeURIComponent(fileName) });
  } catch {
    // 旧客户端不认这个头（预检被拒），退回匿名上传
    uploaded = await post({});
  }

  await requestJson<{ ok: boolean }>(
    `${connection.baseUrl}/api/clipboard/file`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileId: uploaded.fileId }),
    },
    15_000,
  );

  return uploaded;
}

/** 单张文件上传上限（服务端限制 20MB） */
export const FILE_MAX_BYTES = 20_000_000;

/**
 * 上传单张 JPEG 并放到文件剪贴板。
 *
 * `X-File-Name` 会让浏览器先发 CORS 预检。客户端 v4 的
 * `Access-Control-Allow-Headers` 只放行 Authorization/Content-Type，
 * 预检失败会抛 TypeError。因此带名上传失败时自动退回不带该头的请求 ——
 * 老客户端会存成 `<fileId>.jpg`，功能仍然可用。
 */
export async function sendFileToClipboard(
  connection: BridgeConnection,
  blob: Blob,
  fileName: string,
): Promise<UploadedArchive> {
  if (blob.size > FILE_MAX_BYTES) {
    throw new Error('单张超过 20MB，本地服务无法接收。');
  }

  const post = (extraHeaders: Record<string, string>) =>
    requestJson<UploadedArchive>(
      `${connection.baseUrl}/api/files`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg', ...extraHeaders },
        body: blob,
      },
      30_000,
    );

  let uploaded: UploadedArchive;
  try {
    uploaded = await post({ 'X-File-Name': encodeURIComponent(fileName) });
  } catch {
    // 旧客户端不认这个头（预检被拒），退回匿名上传
    uploaded = await post({});
  }

  await requestJson<{ ok: boolean }>(
    `${connection.baseUrl}/api/clipboard/file`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileId: uploaded.fileId }),
    },
    15_000,
  );

  return uploaded;
}

/**
 * 只把 zip 传进服务缓存，不改动剪贴板。
 * 覆盖原文件夹时用它在本地服务里留一份整批压缩包。
 */
export async function uploadArchiveToCache(
  connection: BridgeConnection,
  blob: Blob,
  fileName: string,
): Promise<UploadedArchive> {
  if (blob.size > ARCHIVE_MAX_BYTES) {
    throw new Error('ZIP 超过 250MB，本地服务无法接收，请分批导出。');
  }

  const post = (extraHeaders: Record<string, string>) =>
    requestJson<UploadedArchive>(
      `${connection.baseUrl}/api/archives`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip', ...extraHeaders },
        body: blob,
      },
      60_000,
    );

  try {
    return await post({ 'X-Archive-Name': encodeURIComponent(fileName) });
  } catch {
    return await post({});
  }
}
