/**
 * 压缩策略判定与结果整理（纯逻辑，无 DOM 依赖）。
 */

export type CompressAction = 'skip' | 'convert' | 'compress';

export interface CompressPlanInput {
  fileName: string;
  bytes: number;
  targetBytes: number;
  convertPngToJpeg: boolean;
  /** 超过该体积时尺寸减半（0 表示关闭） */
  halveAboveBytes: number;
}

export interface CompressPlan {
  action: CompressAction;
  /** 输出 MIME 类型 */
  mimeType: 'image/jpeg' | 'image/webp' | 'image/png';
  /** 输出扩展名（含点） */
  extension: '.jpg' | '.webp' | '.png';
  /** 是否需要把尺寸减半再编码 */
  halveDimensions: boolean;
  /** 因体积已达标而跳过 */
  reason?: string;
}

export const PNG_HIGH_QUALITY_EXTENSIONS = ['.png'] as const;

export function planCompression(input: CompressPlanInput): CompressPlan {
  const lower = input.fileName.toLowerCase();
  const isPng = lower.endsWith('.png');
  const isWebp = lower.endsWith('.webp');

  const wantsJpeg = isPng && input.convertPngToJpeg;

  const baseMime: CompressPlan['mimeType'] = wantsJpeg ? 'image/jpeg' : isPng ? 'image/png' : isWebp ? 'image/webp' : 'image/jpeg';
  const baseExt: CompressPlan['extension'] = wantsJpeg ? '.jpg' : isPng ? '.png' : isWebp ? '.webp' : '.jpg';

  // PNG 已达标但开启了「PNG 转 JPG」时不能跳过：
  // 用户要的是格式转换，体积是否达标与它无关。
  if (input.bytes <= input.targetBytes && !wantsJpeg) {
    return {
      action: 'skip',
      mimeType: baseMime,
      extension: baseExt,
      halveDimensions: false,
      reason: 'already-below-target',
    };
  }

  const halve = input.halveAboveBytes > 0 && input.bytes > input.halveAboveBytes;

  return {
    action: wantsJpeg ? 'convert' : 'compress',
    mimeType: baseMime,
    extension: baseExt,
    halveDimensions: halve,
  };
}

export interface CompressOutcome {
  bytes: number;
  mimeType: string;
  width: number;
  height: number;
  /** 压缩后体积反而更大，调用方应保留原图 */
  keptOriginal: boolean;
  /** 实际使用的质量参数（PNG 为 null） */
  quality: number | null;
  /** 实际使用的缩放比例 */
  scale: number;
}

/** 决定最终产物是否被接受：不缩小就保留原图。 */
export function chooseSmaller(
  originalBytes: number,
  candidate: { bytes: number; mimeType: string; width: number; height: number; quality: number | null; scale: number },
): CompressOutcome {
  if (candidate.bytes >= originalBytes) {
    return {
      bytes: originalBytes,
      mimeType: '',
      width: candidate.width,
      height: candidate.height,
      keptOriginal: true,
      quality: null,
      scale: 1,
    };
  }
  return { ...candidate, keptOriginal: false };
}

/** 体积变化百分比（负数表示减少）。 */
export function savingsPercent(originalBytes: number, resultBytes: number): number {
  if (originalBytes <= 0) return 0;
  return ((resultBytes - originalBytes) / originalBytes) * 100;
}
