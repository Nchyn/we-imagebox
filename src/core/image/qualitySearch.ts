/**
 * 压缩搜索算法（纯函数，可在 Worker 与单测中复用）。
 *
 * 与旧版一致的参数：
 * - JPEG/WebP 质量二分：最多 10 次迭代，命中容差 ±5%，保留不超过目标的最大结果。
 * - PNG 缩放二分：最多 4 次迭代，容差 ±8%，最小缩放 0.1。
 */

export const QUALITY_SEARCH = {
  maxIterations: 10,
  tolerance: 0.05,
  minQuality: 0.1,
  maxQuality: 1,
} as const;

export const PNG_SCALE_SEARCH = {
  maxIterations: 4,
  tolerance: 0.08,
  minScale: 0.1,
  maxScale: 1,
} as const;

export interface BinarySearchOptions {
  /** 目标字节数 */
  targetBytes: number;
  /** 允许超出目标的比例，默认取 tolerance */
  tolerance?: number;
  /** 中位数收敛：|size - target| / target <= tolerance 时提前结束 */
  maxIterations?: number;
  min: number;
  max: number;
}

export interface BinarySearchResult {
  /** 最终采用的参数值 */
  value: number;
  /** 迭代次数 */
  iterations: number;
  /** 是否找到不超过目标的解 */
  underTarget: boolean;
}

/**
 * 通用二分搜索：把「参数 → 字节大小」的单调关系求到接近目标的位置。
 * 策略：始终记录「不超过目标的最大参数」作为候选；用容差提前收敛。
 */
export async function searchLargestUnderTarget(
  options: BinarySearchOptions,
  measure: (value: number) => Promise<number>,
): Promise<BinarySearchResult> {
  const tolerance = options.tolerance ?? QUALITY_SEARCH.tolerance;
  const maxIterations = options.maxIterations ?? QUALITY_SEARCH.maxIterations;

  let low = options.min;
  let high = options.max;
  let best = options.min;
  let bestSize = Number.POSITIVE_INFINITY;
  let iterations = 0;
  let underTarget = false;

  while (iterations < maxIterations) {
    iterations += 1;
    const mid = iterations === 1 ? high : (low + high) / 2;
    const size = await measure(mid);

    if (size <= options.targetBytes) {
      if (mid >= best || !underTarget) {
        best = mid;
        bestSize = size;
        underTarget = true;
      }
      low = mid;
      if (size >= options.targetBytes * (1 - tolerance)) break;
    } else {
      high = mid;
    }

    if (high - low <= (options.max - options.min) / 256) break;
  }

  if (!underTarget) {
    // 最大参数都超出目标：返回最大参数，由调用方决定是否保留原图
    best = options.max;
    bestSize = Number.POSITIVE_INFINITY;
  }

  void bestSize;
  return { value: best, iterations, underTarget };
}

/**
 * PNG 缩放搜索：PNG 没有质量参数，只能缩尺寸。
 * 返回应当使用的缩放比例（0.1–1）。
 */
export async function searchPngScale(
  targetBytes: number,
  measure: (scale: number) => Promise<number>,
): Promise<BinarySearchResult> {
  return searchLargestUnderTarget(
    {
      targetBytes,
      tolerance: PNG_SCALE_SEARCH.tolerance,
      maxIterations: PNG_SCALE_SEARCH.maxIterations,
      min: PNG_SCALE_SEARCH.minScale,
      max: PNG_SCALE_SEARCH.maxScale,
    },
    measure,
  );
}

/** 计算按比例缩放后的尺寸，保证两边至少 1px。 */
export function scaledSize(width: number, height: number, scale: number): { width: number; height: number } {
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * 欠压补探的收敛目标：结果达到目标的这个比例就算够贴近，不再往上试。
 *
 * 取 0.85，对应「偏差 ≤ 15%」。曾试过提到 0.92 追求更贴近，但用 13 张真实
 * 素材实测后回退：达标率从 11/13 掉到 5/13，平均编码从 5 次涨到 7.5 次，
 * 而实际输出一个字节都没变 —— 那些在 85%~91% 的图质量已经到 0.96~1.00，
 * 是 JPEG 编码上限，阈值再高也压不出更多。
 */
export const UNDERSHOOT_FLOOR = 0.85;

/**
 * 判断一次编码结果是否「明显欠压」，值得继续向上探。
 *
 * 背景：guessInitialQuality 给的起始质量是按分辨率粗估的保守值。
 * 如果它压出来就远小于目标，说明这张图比估算的更好压，
 * 原逻辑会直接收工，白白浪费预算（实测有的图只用到 31%）。
 */
export function isUndershoot(bytes: number, targetBytes: number, floor = UNDERSHOOT_FLOOR): boolean {
  if (targetBytes <= 0) return false;
  return bytes <= targetBytes && bytes < targetBytes * floor;
}

/**
 * 欠压时向上补探：在 [fromQuality, 1] 区间找「不超过目标的最大质量」。
 *
 * 与主二分不同，这里的 `from` 已经确认不超目标，所以从它往上走。
 * 若 1.0 仍不超目标，直接返回 1.0（已经压到 JPEG 上限，无法更贴近）。
 */
export async function searchHigherQuality(
  targetBytes: number,
  fromQuality: number,
  measure: (quality: number) => Promise<number>,
  maxIterations = 8,
): Promise<BinarySearchResult> {
  const upper: number = QUALITY_SEARCH.maxQuality;
  let low = fromQuality;
  let high = upper;
  let best = fromQuality;
  let iterations = 0;

  // 先试上限：很多小图在 1.0 也够不到目标，这一步能直接收敛
  const topSize = await measure(upper);
  iterations += 1;
  if (topSize <= targetBytes) {
    return { value: upper, iterations, underTarget: true };
  }

  while (iterations < maxIterations && high - low > 1e-4) {
    iterations += 1;
    const mid = (low + high) / 2;
    const size = await measure(mid);
    if (size <= targetBytes) {
      best = mid;
      low = mid;
    } else {
      high = mid;
    }
  }

  return { value: best, iterations, underTarget: true };
}

/**
 * 二分搜索质量参数时的初始猜测：高分辨率图通常需要更低质量，这里用分辨率粗略估计。
 *
 * 档位刻意保持偏低。曾整体抬高到 0.97/0.92/0.86/0.78/0.68，用 13 张真实素材
 * 实测后回退：平均编码只省 0.3 次，但部分图反而变差 —— 起点抬高后第一次就
 * 落在 85%~92% 区间，被判定「够近」直接收工，不再精修。
 * 例如 1280×486 打 140KB 从 98% 掉到 86%。
 * 低起点配合补探更稳：起点必然欠压 → 触发补探 → 收敛到真正的最大值。
 */
export function guessInitialQuality(pixelCount: number, targetBytes: number): number {
  const bytesPerPixel = targetBytes / Math.max(1, pixelCount);
  if (bytesPerPixel >= 0.5) return 0.92;
  if (bytesPerPixel >= 0.25) return 0.86;
  if (bytesPerPixel >= 0.12) return 0.78;
  if (bytesPerPixel >= 0.06) return 0.68;
  return 0.55;
}
