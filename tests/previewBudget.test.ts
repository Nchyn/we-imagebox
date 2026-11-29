import { describe, expect, it } from 'vitest';
import {
  PIXEL_BUDGET,
  SHRINK_FACTOR,
  fitToByteLimit,
  initialScaleForBudget,
} from '../src/tools/image-stitcher/previewBudget';

const MB = 1024 * 1024;

describe('像素预算', () => {
  it('预算内的图不缩放', () => {
    expect(initialScaleForBudget({ width: 1000, height: 1000 })).toBe(1);
  });

  it('超预算的图按 0.9 递缩到预算内', () => {
    const scale = initialScaleForBudget({ width: 6000, height: 4000 });
    const pixels = 6000 * scale * 4000 * scale;
    expect(pixels).toBeLessThanOrEqual(PIXEL_BUDGET);
  });

  it('极小的比例不会无限循环', () => {
    const scale = initialScaleForBudget({ width: 400_000, height: 400_000 });
    // 下限附近停下，不会缩到 0
    expect(scale).toBeGreaterThan(0);
    expect(scale).toBeLessThanOrEqual(0.03);
  });
});

describe('按字节上限收缩', () => {
  it('首次未超限时不做缩放', async () => {
    const calls: number[] = [];
    const result = await fitToByteLimit({ width: 800, height: 600 }, 10 * MB, async (scale) => {
      calls.push(scale);
      return 5 * MB;
    });
    expect(result.scale).toBe(1);
    expect(result.bytes).toBe(5 * MB);
    expect(calls).toEqual([1]);
  });

  it('超限时按 0.9 等比递缩直到合格', async () => {
    const sizes: { width: number; height: number }[] = [];
    const result = await fitToByteLimit({ width: 4000, height: 3000 }, 20 * MB, async (scale, size) => {
      sizes.push(size);
      // 体积近似与像素数成正比
      return Math.round(30 * MB * scale * scale);
    });
    expect(result.bytes).toBeLessThanOrEqual(20 * MB);
    expect(result.scale).toBeLessThan(1);
    // 每轮尺寸都等比于原始尺寸
    for (const size of sizes) {
      const ratio = size.width / 4000;
      expect(Math.abs(size.height / 3000 - ratio)).toBeLessThan(0.002);
    }
    // 步长是 0.9 的幂
    const log = Math.log(result.scale) / Math.log(SHRINK_FACTOR);
    expect(Math.abs(log - Math.round(log))).toBeLessThan(1e-6);
  });

  it('编码失败时返回 null 而不抛错', async () => {
    const result = await fitToByteLimit({ width: 1000, height: 1000 }, 20 * MB, async () => null);
    expect(result.bytes).toBeNull();
  });

  it('永远收敛不了时用尽重试并返回最后一次结果', async () => {
    const result = await fitToByteLimit({ width: 2000, height: 2000 }, 1, async () => 999);
    // 缩了 40 轮仍超标，返回尽力而为的结果而不是 null
    expect(result.bytes).toBe(999);
    expect(result.scale).toBeLessThan(0.05);
    expect(result.attempts).toBe(40);
  });
});
