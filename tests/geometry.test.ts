import { describe, expect, it } from 'vitest';
import {
  hasTrim,
  resolveResize,
  resolveTrimEdges,
  transformedSize,
} from '../src/core/image/geometry';

describe('resolveTrimEdges', () => {
  it('像素模式：四向独立裁切', () => {
    expect(
      resolveTrimEdges({ edges: { top: 10, bottom: 20, left: 30, right: 40 }, ratio: false }, 800, 600),
    ).toEqual({ top: 10, bottom: 20, left: 30, right: 40 });
  });

  it('百分比模式：按对应边长换算', () => {
    expect(
      resolveTrimEdges({ edges: { top: 10, bottom: 0, left: 50, right: 0 }, ratio: true }, 800, 600),
    ).toEqual({ top: 60, bottom: 0, left: 400, right: 0 });
  });

  it('最小保留边保护：裁切总量不超过源尺寸 - MIN_EDGE', () => {
    const result = resolveTrimEdges(
      { edges: { top: 10000, bottom: 10000, left: 0, right: 0 }, ratio: false },
      800,
      600,
    );
    // 高度 600：剩余必须 ≥ MIN_EDGE(16)
    expect(result.top + result.bottom).toBeLessThanOrEqual(600 - 16);
  });

  it('负数与非法值按 0 处理', () => {
    expect(
      resolveTrimEdges({ edges: { top: -5, bottom: NaN, left: 10, right: 0 }, ratio: false }, 800, 600),
    ).toEqual({ top: 0, bottom: 0, left: 10, right: 0 });
  });
});

describe('hasTrim', () => {
  it('任一方向 > 0 判定为有裁切', () => {
    expect(hasTrim({ edges: { top: 0, bottom: 5, left: 0, right: 0 }, ratio: false })).toBe(true);
    expect(hasTrim({ edges: { top: 0, bottom: 0, left: 0, right: 0 }, ratio: true })).toBe(false);
  });
});

describe('transformedSize', () => {
  it('90/270 旋转宽高互换', () => {
    expect(transformedSize(800, 600, 90)).toEqual({ width: 600, height: 800 });
    expect(transformedSize(800, 600, 270)).toEqual({ width: 600, height: 800 });
  });
  it('0/180 尺寸不变', () => {
    expect(transformedSize(800, 600, 0)).toEqual({ width: 800, height: 600 });
    expect(transformedSize(800, 600, 180)).toEqual({ width: 800, height: 600 });
  });
});

describe('resolveResize', () => {
  it('全部 AUTO 返回 null', () => {
    expect(resolveResize(800, 600, { width: 'auto', height: 'auto', percent: 'auto' })).toBeNull();
  });
  it('百分比 100 返回 null', () => {
    expect(resolveResize(800, 600, { width: 'auto', height: 'auto', percent: '100' })).toBeNull();
  });
  it('宽高都填 = 等比适配（默认锁定比例，不拉伸）', () => {
    // 800x600（4:3）适配到 300x200 → 高度受限，宽 267
    expect(resolveResize(800, 600, { width: '300', height: '200', percent: 'auto' })).toEqual({
      width: 267,
      height: 200,
    });
  });
  it('宽高都填 + 关闭锁定比例 = 精确尺寸（拉伸）', () => {
    expect(
      resolveResize(
        800,
        600,
        { width: '300', height: '200', percent: 'auto' },
        { lockAspect: false },
      ),
    ).toEqual({ width: 300, height: 200 });
  });
  it('只填宽度 = 保持比例', () => {
    expect(resolveResize(800, 600, { width: '400', height: 'auto', percent: 'auto' })).toEqual({
      width: 400,
      height: 300,
    });
  });
  it('只填高度 = 保持比例', () => {
    expect(resolveResize(800, 600, { width: 'auto', height: '300', percent: 'auto' })).toEqual({
      width: 400,
      height: 300,
    });
  });
  it('百分比等比缩放', () => {
    expect(resolveResize(800, 600, { width: 'auto', height: 'auto', percent: '50' })).toEqual({
      width: 400,
      height: 300,
    });
  });
});

describe('resolveResize 锁定比例（lockAspect）', () => {
  it('宽高都填 + 默认 lockAspect：等比适配，不拉伸变形', () => {
    // 1200x400（3:1）适配到 1140x640 → 长边贴合 1140，高度按比例
    const result = resolveResize(1200, 400, { width: '1140', height: '640', percent: 'auto' });
    expect(result).toEqual({ width: 1140, height: 380 });
  });

  it('方形图适配到宽幅框：高度受限', () => {
    // 240x240 适配到 1140x640 → 高度贴合 640，宽度 640
    const result = resolveResize(240, 240, { width: '1140', height: '640', percent: 'auto' });
    expect(result).toEqual({ width: 640, height: 640 });
  });

  it('不同原比例不会被压成同一尺寸', () => {
    const a = resolveResize(1200, 400, { width: '1140', height: '640', percent: 'auto' });
    const b = resolveResize(240, 240, { width: '1140', height: '640', percent: 'auto' });
    expect(a).not.toEqual(b);
  });

  it('lockAspect=false 时强制拉伸到精确尺寸', () => {
    const result = resolveResize(
      1200,
      400,
      { width: '1140', height: '640', percent: 'auto' },
      { lockAspect: false },
    );
    expect(result).toEqual({ width: 1140, height: 640 });
  });

  it('只填宽度时始终等比（不受 lockAspect 影响）', () => {
    const locked = resolveResize(1200, 400, { width: '600', height: 'auto', percent: 'auto' });
    const unlocked = resolveResize(
      1200,
      400,
      { width: '600', height: 'auto', percent: 'auto' },
      { lockAspect: false },
    );
    expect(locked).toEqual({ width: 600, height: 200 });
    expect(unlocked).toEqual({ width: 600, height: 200 });
  });
});
