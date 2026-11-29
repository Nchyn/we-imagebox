import { describe, expect, it } from 'vitest';
import {
  STITCH_DEFAULTS,
  layoutSheet,
  previewScale,
  sortImages,
  type StitchImage,
} from '../src/core/stitch/layout';

const img = (name: string, width: number, height: number, id = name): StitchImage => ({
  id,
  name,
  width,
  height,
});

const options = {
  gap: STITCH_DEFAULTS.gap,
  margin: STITCH_DEFAULTS.margin,
  showLabels: true,
  labelHeight: STITCH_DEFAULTS.labelHeight,
  maxEdge: STITCH_DEFAULTS.maxEdge,
  mode: 'by-height' as const,
  columns: 3,
};

describe('排序', () => {
  it('先按高度升序，再按文件名自然序', () => {
    const sorted = sortImages([img('b2.png', 100, 300), img('b10.png', 100, 300), img('a.png', 50, 200)]);
    expect(sorted.map((item) => item.name)).toEqual(['a.png', 'b2.png', 'b10.png']);
  });
});

describe('拼接排版', () => {
  it('高度变化时换行，结果与旧版一致', () => {
    const layout = layoutSheet(
      [img('a', 600, 200), img('b', 300, 200), img('c', 200, 400)],
      options,
    );
    // 行1: 600 + 15 + 300 = 915，单元格高 200+20=220
    // 行2: 200 宽，高 420
    // 宽 = 15 + 915 + 15 = 945；高 = 15 + 220 + 15 + 420 + 15 = 685
    expect(layout.width).toBe(945);
    expect(layout.height).toBe(685);
    expect(layout.rows).toBe(2);
    expect(layout.overflow).toBe(false);
  });

  it('同高度图片排在同一行', () => {
    const layout = layoutSheet([img('a', 200, 100), img('b', 200, 100), img('c', 200, 100)], options);
    expect(layout.rows).toBe(1);
    expect(layout.width).toBe(15 + 200 * 3 + 15 * 2 + 15);
  });

  it('行宽超过上限时换行', () => {
    const layout = layoutSheet(
      [img('a', 4000, 100), img('b', 4000, 100)],
      { ...options, maxEdge: 8000, showLabels: false },
    );
    // 4000 + 15 + 4000 = 8015 > 8000，应换行后整体缩放到 0.75
    expect(layout.scale).toBeLessThanOrEqual(1);
    expect(layout.width).toBeLessThanOrEqual(8000);
  });

  it('单行模式强制不换行', () => {
    const layout = layoutSheet([img('a', 600, 200), img('b', 600, 400)], {
      ...options,
      mode: 'single-row',
    });
    expect(layout.rows).toBe(1);
  });

  it('网格模式按固定列数排列', () => {
    const layout = layoutSheet(
      [img('a', 100, 100), img('b', 100, 100), img('c', 100, 100), img('d', 100, 100)],
      { ...options, mode: 'grid', columns: 2, showLabels: false },
    );
    expect(layout.rows).toBe(2);
    expect(layout.placements).toHaveLength(4);
    // 第 3 张应回到第 1 列
    expect(layout.placements[2].x).toBe(layout.placements[0].x);
  });

  it('全部缩放仍超限时标记 overflow', () => {
    const layout = layoutSheet([img('huge', 20000, 20000)], { ...options, maxEdge: 8000 });
    expect(layout.overflow).toBe(true);
    expect(layout.scale).toBe(0.5);
  });

  it('标签关闭时不占高度', () => {
    const withLabel = layoutSheet([img('a', 100, 100)], options);
    const withoutLabel = layoutSheet([img('a', 100, 100)], { ...options, showLabels: false });
    expect(withLabel.height - withoutLabel.height).toBe(STITCH_DEFAULTS.labelHeight);
  });
});

describe('预览缩放', () => {
  it('超过最长边时按比例缩小', () => {
    expect(previewScale({ width: 4000, height: 2000 }, 2000)).toBeCloseTo(0.5, 5);
    expect(previewScale({ width: 800, height: 600 }, 2000)).toBe(1);
  });
});
