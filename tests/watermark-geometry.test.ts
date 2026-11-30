import { describe, expect, it } from 'vitest';
import {
  GRID_INSET_RATIO,
  handlePositions,
  HANDLE_SIZE,
  hitHandle,
  hitRect,
  normalizedToPosition,
  positionToNormalized,
  resizeRect,
  ROTATE_OFFSET,
  type Rect,
} from '../src/core/image/watermark';

describe('positionToNormalized', () => {
  it('四角按 5% 内边距映射', () => {
    expect(positionToNormalized('top-left')).toEqual({ x: GRID_INSET_RATIO, y: GRID_INSET_RATIO });
    expect(positionToNormalized('bottom-right')).toEqual({
      x: 1 - GRID_INSET_RATIO,
      y: 1 - GRID_INSET_RATIO,
    });
  });

  it('边中点单轴居中', () => {
    expect(positionToNormalized('top')).toEqual({ x: 0.5, y: GRID_INSET_RATIO });
    expect(positionToNormalized('left')).toEqual({ x: GRID_INSET_RATIO, y: 0.5 });
  });

  it('居中为 0.5/0.5', () => {
    expect(positionToNormalized('center')).toEqual({ x: 0.5, y: 0.5 });
  });
});

describe('normalizedToPosition', () => {
  it('九宫格中心点反解为原枚举', () => {
    for (const position of ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const) {
      const { x, y } = positionToNormalized(position);
      expect(normalizedToPosition(x, y)).toBe(position);
    }
  });

  it('自由坐标映射到最近的格子', () => {
    expect(normalizedToPosition(0.1, 0.1)).toBe('top-left');
    expect(normalizedToPosition(0.5, 0.9)).toBe('bottom');
    expect(normalizedToPosition(0.9, 0.5)).toBe('right');
  });
});

describe('handlePositions', () => {
  const rect: Rect = { x: 100, y: 50, width: 200, height: 100 };

  it('返回 8 个缩放手柄 + 1 个旋转手柄', () => {
    const handles = handlePositions(rect);
    expect(handles).toHaveLength(9);
    expect(handles.filter((h) => h.id === 'rotate')).toHaveLength(1);
  });

  it('角点与边中点坐标正确', () => {
    const map = new Map(handlePositions(rect).map((h) => [h.id, h]));
    expect(map.get('nw')).toMatchObject({ x: 100, y: 50 });
    expect(map.get('se')).toMatchObject({ x: 300, y: 150 });
    expect(map.get('n')).toMatchObject({ x: 200, y: 50 });
    expect(map.get('e')).toMatchObject({ x: 300, y: 100 });
  });

  it('旋转手柄位于上边中点上方', () => {
    const map = new Map(handlePositions(rect).map((h) => [h.id, h]));
    expect(map.get('rotate')).toMatchObject({ x: 200, y: 50 - ROTATE_OFFSET });
  });
});

describe('hitHandle / hitRect', () => {
  const rect: Rect = { x: 100, y: 50, width: 200, height: 100 };

  it('命中角落手柄', () => {
    expect(hitHandle(rect, 100, 50)).toBe('nw');
    expect(hitHandle(rect, 300, 150)).toBe('se');
  });

  it('远离手柄返回 null', () => {
    expect(hitHandle(rect, 180, 90)).toBeNull();
  });

  it('包围框内判定用于拖拽移动', () => {
    expect(hitRect(rect, 200, 100)).toBe(true);
    expect(hitRect(rect, 50, 100)).toBe(false);
  });

  it('手柄容差随 HANDLE_SIZE 生效', () => {
    const near = 100 + HANDLE_SIZE / 2 + 1;
    expect(hitHandle(rect, near, 50)).toBeTruthy();
  });
});

describe('resizeRect', () => {
  const rect: Rect = { x: 100, y: 100, width: 100, height: 100 };

  it('拖右下角等比：宽高同步增加', () => {
    const next = resizeRect(rect, 'se', 50, 50, { keepAspect: true, fromCenter: false });
    expect(next.width).toBeCloseTo(150, 0);
    expect(next.height).toBeCloseTo(150, 0);
  });

  it('拖右边中点：只改宽度', () => {
    const next = resizeRect(rect, 'e', 50, 999, { keepAspect: false, fromCenter: false });
    expect(next.width).toBeCloseTo(150, 0);
    expect(next.height).toBeCloseTo(100, 0);
  });

  it('拖下边中点：只改高度', () => {
    const next = resizeRect(rect, 's', 999, 40, { keepAspect: false, fromCenter: false });
    expect(next.height).toBeCloseTo(140, 0);
    expect(next.width).toBeCloseTo(100, 0);
  });

  it('Alt 以中心为基准对称扩展', () => {
    const next = resizeRect(rect, 'se', 40, 40, { keepAspect: false, fromCenter: true });
    const cx = rect.x + rect.width / 2;
    const ncx = next.x + next.width / 2;
    expect(ncx).toBeCloseTo(cx, 0);
  });

  it('不会产生负尺寸', () => {
    const next = resizeRect(rect, 'e', -999, 0, { keepAspect: false, fromCenter: false });
    expect(next.width).toBeGreaterThan(0);
    expect(next.height).toBeGreaterThan(0);
  });

  it('旋转手柄不做缩放', () => {
    expect(resizeRect(rect, 'rotate', 20, 20, { keepAspect: true, fromCenter: false })).toBe(rect);
  });
});
