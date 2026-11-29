/**
 * 预览体积控制：保证产出的 PNG 不超过给定字节上限。
 *
 * 浏览器右键「复制图片」时一律把图重编码为 PNG，剪贴板里放的就是 PNG 流，
 * 所以预览直接产出 PNG —— 量到的字节数就是剪贴板实际大小。
 */

/** 单张画布的像素预算。画布 4 字节/像素，编码时浏览器还会再持有一份。 */
export const PIXEL_BUDGET = 16_000_000;

/** 每次收缩的比例（宽高等比） */
export const SHRINK_FACTOR = 0.9;

/** 最多重试次数，防御性上限，正常几张就收敛 */
const MAX_ATTEMPTS = 40;

export interface Size {
  width: number;
  height: number;
}

/**
 * 计算初始缩放：像素数超过预算时先缩下来，避免一上来就 OOM。
 * 返回不超过 1 的比例。
 */
export function initialScaleForBudget(
  size: Size,
  budget: number = PIXEL_BUDGET,
  factor: number = SHRINK_FACTOR,
): number {
  const pixels = size.width * size.height;
  if (pixels <= budget) return 1;
  let scale = 1;
  while (size.width * scale * size.height * scale > budget && scale > 0.02) {
    scale *= factor;
  }
  return scale;
}

/**
 * 反复「量体积 → 超了就缩」，直到合格。
 * measure 收到当前比例，返回该比例下的字节数（null 表示编码失败）。
 *
 * 收敛不了时（缩到最小仍超标、或用尽重试次数）返回最后一次的测量结果，
 * 让调用方仍能显示点什么，而不是把预览变成空白。
 */
export async function fitToByteLimit(
  size: Size,
  limit: number,
  measure: (scale: number, size: Size) => Promise<number | null>,
  options: { budget?: number; factor?: number } = {},
): Promise<{ scale: number; bytes: number | null; attempts: number }> {
  const factor = options.factor ?? SHRINK_FACTOR;
  let scale = initialScaleForBudget(size, options.budget ?? PIXEL_BUDGET, factor);
  let best: { scale: number; bytes: number } | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const scaled: Size = {
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
    };
    const bytes = await measure(scale, scaled);

    // 编码失败：用已测到的最好结果，没有就如实返回 null
    if (bytes === null) {
      return best
        ? { scale: best.scale, bytes: best.bytes, attempts: attempt }
        : { scale, bytes: null, attempts: attempt };
    }

    best = { scale, bytes };
    if (bytes <= limit) return { scale, bytes, attempts: attempt };
    // 已经小到不能再缩，接受现状
    if (Math.min(scaled.width, scaled.height) <= 1) {
      return { scale, bytes, attempts: attempt };
    }
    scale *= factor;
  }

  return { scale: best?.scale ?? scale, bytes: best?.bytes ?? null, attempts: MAX_ATTEMPTS };
}
