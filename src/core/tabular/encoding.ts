/**
 * 文本解码与编码探测（浏览器端）。
 * 顺序：BOM → UTF-8 严格解码 → GB18030 回退（Excel 导出的常见情况）。
 */

export type DetectedEncoding = 'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be' | 'gb18030';

export interface DecodeResult {
  text: string;
  encoding: DetectedEncoding;
  /** 探测是否依赖回退路径（用于 UI 提示，可手动纠正） */
  fallback: boolean;
}

export function decodeBytes(buffer: ArrayBuffer): DecodeResult {
  const bytes = new Uint8Array(buffer);

  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder('utf-8').decode(bytes.subarray(3)),
      encoding: 'utf-8-bom',
      fallback: false,
    };
  }

  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: new TextDecoder('utf-16le').decode(bytes.subarray(2)),
      encoding: 'utf-16le',
      fallback: false,
    };
  }

  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return {
      text: new TextDecoder('utf-16be').decode(bytes.subarray(2)),
      encoding: 'utf-16be',
      fallback: false,
    };
  }

  try {
    const strict = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: strict, encoding: 'utf-8', fallback: false };
  } catch {
    /* 非 UTF-8，继续尝试 GB18030 */
  }

  try {
    const gb = new TextDecoder('gb18030').decode(bytes);
    return { text: gb, encoding: 'gb18030', fallback: true };
  } catch {
    /* 最终回退：宽松 UTF-8，避免直接失败 */
    return {
      text: new TextDecoder('utf-8').decode(bytes),
      encoding: 'utf-8',
      fallback: true,
    };
  }
}

/** 手动按指定编码重新解码 */
export function decodeWith(buffer: ArrayBuffer, encoding: DetectedEncoding): string {
  const bytes = new Uint8Array(buffer);
  if (encoding === 'utf-8-bom') {
    const start = bytes.length >= 3 && bytes[0] === 0xef ? 3 : 0;
    return new TextDecoder('utf-8').decode(bytes.subarray(start));
  }
  if (encoding === 'utf-16le') {
    const start = bytes.length >= 2 && bytes[0] === 0xff ? 2 : 0;
    return new TextDecoder('utf-16le').decode(bytes.subarray(start));
  }
  if (encoding === 'utf-16be') {
    const start = bytes.length >= 2 && bytes[0] === 0xfe ? 2 : 0;
    return new TextDecoder('utf-16be').decode(bytes.subarray(start));
  }
  return new TextDecoder(encoding).decode(bytes);
}

export function encodingLabel(encoding: DetectedEncoding): string {
  switch (encoding) {
    case 'utf-8-bom':
      return 'UTF-8 (BOM)';
    case 'utf-16le':
      return 'UTF-16 LE';
    case 'utf-16be':
      return 'UTF-16 BE';
    case 'gb18030':
      return 'GB18030';
    case 'utf-8':
    default:
      return 'UTF-8';
  }
}
