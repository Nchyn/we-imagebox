/**
 * 图片处理的几何计算：修剪 / 缩放 / 旋转翻转尺寸。纯函数，无 DOM 依赖。
 */

export interface TrimEdges {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface TrimSpec {
  edges: TrimEdges;
  /** true = 四向按同一百分比等比内缩（输入值切换为 % 语义）；false = 像素 */
  ratio: boolean;
}

/** 最小保留边长（px），防止裁切把图裁没。 */
export const MIN_EDGE = 16;

/**
 * 解析有效修剪边（px，已按源尺寸与最小保留边收敛）。
 * ratio=true 时输入值解释为百分比：px = round(value / 100 × 对应边长)。
 */
export function resolveTrimEdges(spec: TrimSpec, srcW: number, srcH: number): TrimEdges {
  const clamp = (value: number): number =>
    Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

  const toPx = (value: number, base: number): number =>
    spec.ratio ? Math.round((clamp(value) / 100) * base) : clamp(value);

  let top = toPx(spec.edges.top, srcH);
  let bottom = toPx(spec.edges.bottom, srcH);
  let left = toPx(spec.edges.left, srcW);
  let right = toPx(spec.edges.right, srcW);

  // 收敛：保证剩余区域 ≥ MIN_EDGE
  const maxVertical = Math.max(0, srcH - MIN_EDGE);
  if (top + bottom > maxVertical) {
    const scaleDown = maxVertical / (top + bottom);
    top = Math.floor(top * scaleDown);
    bottom = maxVertical - top;
  }
  const maxHorizontal = Math.max(0, srcW - MIN_EDGE);
  if (left + right > maxHorizontal) {
    const scaleDown = maxHorizontal / (left + right);
    left = Math.floor(left * scaleDown);
    right = maxHorizontal - left;
  }
  return { top, bottom, left, right };
}

export type FlipMode = 'no' | 'horizontal' | 'vertically';
export type RotationDegrees = 0 | 90 | 180 | 270;

/** 旋转后的画布尺寸（90/270 宽高互换）。 */
export function transformedSize(
  width: number,
  height: number,
  rotation: RotationDegrees,
): { width: number; height: number } {
  return rotation === 90 || rotation === 270
    ? { width: height, height: width }
    : { width, height };
}

export interface ResizeSpec {
  /** 'auto' 或数字字符串 */
  width: string;
  height: string;
  percent: string;
}

export interface ResizeResult {
  width: number;
  height: number;
}

export interface ResolveResizeOptions {
  /**
   * 锁定比例：宽高都填时按「短边贴合」等比缩放，而不是强制拉伸到精确宽高。
   * 默认 true —— 避免把不同比例的图压成同一尺寸。
   */
  lockAspect?: boolean;
}

/**
 * 解析缩放目标。
 * - 只填宽/高之一：等比缩放（保持原比例）
 * - 宽高都填 + lockAspect（默认）：等比适配到该框内（contain，不拉伸不变形）
 * - 宽高都填 + !lockAspect：精确尺寸（允许拉伸变形）
 * - 百分比：等比缩放；全部 AUTO 或 100% 返回 null（不缩放）
 */
export function resolveResize(
  srcW: number,
  srcH: number,
  spec: ResizeSpec,
  options: ResolveResizeOptions = {},
): ResizeResult | null {
  const lockAspect = options.lockAspect !== false;
  const parse = (raw: string): number | null => {
    const value = Number(raw);
    return raw !== '' && raw !== 'auto' && Number.isFinite(value) && value > 0
      ? Math.round(value)
      : null;
  };

  const width = parse(spec.width);
  const height = parse(spec.height);
  const percent = parse(spec.percent);

  if (width !== null && height !== null) {
    if (!lockAspect) {
      // 精确尺寸（拉伸）
      return { width: Math.max(1, width), height: Math.max(1, height) };
    }
    // 等比适配：按能装进 width×height 的最大比例缩放，不放大过原图
    const scale = Math.min(width / srcW, height / srcH);
    return {
      width: Math.max(1, Math.round(srcW * scale)),
      height: Math.max(1, Math.round(srcH * scale)),
    };
  }
  if (width !== null) {
    return { width, height: Math.max(1, Math.round((srcH * width) / srcW)) };
  }
  if (height !== null) {
    return { width: Math.max(1, Math.round((srcW * height) / srcH)), height };
  }
  if (percent !== null && percent !== 100) {
    return {
      width: Math.max(1, Math.round((srcW * percent) / 100)),
      height: Math.max(1, Math.round((srcH * percent) / 100)),
    };
  }
  return null;
}

/** 是否有生效的修剪（任一方向 > 0）。 */
export function hasTrim(spec: TrimSpec): boolean {
  const { top, bottom, left, right } = spec.edges;
  return top > 0 || bottom > 0 || left > 0 || right > 0;
}
