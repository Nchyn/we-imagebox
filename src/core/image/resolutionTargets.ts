/**
 * 分辨率 → 目标体积对照表。
 * 与旧版 compressor_to_filename v5.6.6 的 RESOLUTION_TARGETS 完全一致（单位 KB，十进制）。
 * 匹配时忽略朝向：用 max×min 作为键，因此 1920×1080 与 1080×1920 视作同一条规则。
 */
export interface ResolutionTarget {
  width: number;
  height: number;
  kb: number;
}

export const RESOLUTION_TARGETS: readonly ResolutionTarget[] = [
  { width: 1140, height: 640, kb: 300 },
  { width: 370, height: 245, kb: 100 },
  { width: 1080, height: 1920, kb: 500 },
  { width: 3840, height: 652, kb: 900 },
  { width: 3840, height: 778, kb: 900 },
  { width: 1242, height: 1249, kb: 160 },
  { width: 1242, height: 1242, kb: 160 },
  { width: 384, height: 216, kb: 40 },
  { width: 5040, height: 1020, kb: 3800 },
  { width: 5040, height: 1214, kb: 3800 },
  { width: 4000, height: 1020, kb: 3800 },
  { width: 4000, height: 1214, kb: 3800 },
  { width: 1080, height: 608, kb: 150 },
  { width: 380, height: 254, kb: 40 },
] as const;

/** 归一化键：长效边×短效边，保证横竖构图命中同一条规则。 */
export function resolutionKey(width: number, height: number): string {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  return `${long}x${short}`;
}

const RESOLUTION_INDEX = new Map<string, number>(
  RESOLUTION_TARGETS.map((item) => [
    resolutionKey(item.width, item.height),
    item.kb,
  ]),
);

/** 精确命中分辨率表；未命中返回 null。 */
export function matchResolution(width: number, height: number): number | null {
  return RESOLUTION_INDEX.get(resolutionKey(width, height)) ?? null;
}
