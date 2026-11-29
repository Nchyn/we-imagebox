/**
 * 长图拼接排版（纯函数）。
 * 默认值与旧版 pixmix 一致：间距 15、外边距 15、标签高 20、上限 8000、缩放阶梯 1 / 0.75 / 0.5。
 */

export const STITCH_DEFAULTS = {
  gap: 15,
  margin: 15,
  labelHeight: 20,
  labelFontSize: 16,
  maxEdge: 8000,
  scaleSteps: [1, 0.75, 0.5] as const,
  background: '#1f1f1f',
  cellBackground: '#303030',
  labelColor: '#ffffff',
  borderColor: '#434343',
} as const;

export type GroupMode = 'by-height' | 'single-row' | 'grid';

export interface StitchImage {
  id: string;
  name: string;
  width: number;
  height: number;
}

export interface StitchOptions {
  gap: number;
  margin: number;
  showLabels: boolean;
  labelHeight: number;
  maxEdge: number;
  mode: GroupMode;
  /** grid 模式下的固定列数 */
  columns: number;
}

export interface PlacedImage {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StitchLayout {
  width: number;
  height: number;
  placements: PlacedImage[];
  rows: number;
  /** 最终作用于全部图片的缩放系数 */
  scale: number;
  /** 若为 true 说明即使最小缩放仍超出上限 */
  overflow: boolean;
}

/** 排序：高度升序，其次文件名自然序（数字按数值比较）。 */
export function sortImages(images: StitchImage[]): StitchImage[] {
  return [...images].sort((a, b) => {
    if (a.height !== b.height) return a.height - b.height;
    return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  });
}

function scaled(images: StitchImage[], scale: number): StitchImage[] {
  return images.map((image) => ({
    ...image,
    width: Math.max(1, Math.round(image.width * scale)),
    height: Math.max(1, Math.round(image.height * scale)),
  }));
}

/** 按缩放后的尺寸排版一次（不含自动降级）。 */
function layoutOnce(images: StitchImage[], options: StitchOptions, scale: number): StitchLayout {
  const list = scaled(images, scale);
  const { gap, margin } = options;
  const labelH = options.showLabels ? options.labelHeight : 0;

  const placements: PlacedImage[] = [];
  let cursorX = margin;
  let cursorY = margin;
  let rowHeight = 0;
  let maxX = 0;
  let rows = 0;

  const flushRow = () => {
    cursorX = margin;
    cursorY += rowHeight + gap;
    rowHeight = 0;
    rows += 1;
  };

  let lastHeight = -1;

  for (const image of list) {
    const cellHeight = image.height + labelH;
    const cellWidth = image.width;

    const shouldBreak = (() => {
      if (placements.length === 0) return false;
      if (options.mode === 'grid') return false;
      if (options.mode === 'single-row') return false;
      if (cursorX === margin) return false;
      // 高度变化时换行
      if (image.height !== lastHeight) return true;
      return cursorX + cellWidth > options.maxEdge;
    })();

    if (shouldBreak) {
      flushRow();
    }

    placements.push({
      id: image.id,
      name: image.name,
      x: cursorX,
      y: cursorY,
      width: image.width,
      height: image.height,
    });

    cursorX += cellWidth + gap;
    maxX = Math.max(maxX, cursorX - gap);
    rowHeight = Math.max(rowHeight, cellHeight);
    lastHeight = image.height;
  }

  if (placements.length > 0) {
    cursorX = margin;
    cursorY += rowHeight;
    rows += 1;
  }

  const width = Math.max(maxX + margin, margin * 2);
  const height = Math.max(cursorY + margin, margin * 2);

  return { width, height, placements, rows, scale, overflow: false };
}

/** grid 模式的独立排版：固定列数，列宽取最大图宽。 */
function layoutGrid(images: StitchImage[], options: StitchOptions, scale: number): StitchLayout {
  const list = scaled(images, scale);
  const { gap, margin } = options;
  const labelH = options.showLabels ? options.labelHeight : 0;
  const columns = Math.max(1, options.columns);

  const colWidths: number[] = [];
  for (const image of list) {
    const col = colWidths.length % columns;
    colWidths[col] = Math.max(colWidths[col] ?? 0, image.width);
  }

  const placements: PlacedImage[] = [];
  const colX: number[] = [];
  let x = margin;
  for (let c = 0; c < columns; c += 1) {
    colX[c] = x;
    x += (colWidths[c] ?? 0) + gap;
  }

  const rowHeights: number[] = [];
  list.forEach((image, index) => {
    const row = Math.floor(index / columns);
    rowHeights[row] = Math.max(rowHeights[row] ?? 0, image.height + labelH);
  });

  const rowY: number[] = [];
  let y = margin;
  for (let r = 0; r < rowHeights.length; r += 1) {
    rowY[r] = y;
    y += rowHeights[r] + gap;
  }

  list.forEach((image, index) => {
    const row = Math.floor(index / columns);
    const col = index % columns;
    placements.push({
      id: image.id,
      name: image.name,
      x: colX[col],
      y: rowY[row],
      width: image.width,
      height: image.height,
    });
  });

  const width = margin * 2 + colWidths.reduce((sum, w) => sum + w, 0) + gap * (colWidths.length - 1);
  const height = margin * 2 + rowHeights.reduce((sum, h) => sum + h, 0) + gap * (rowHeights.length - 1);

  return {
    width: Math.max(width, margin * 2),
    height: Math.max(height, margin * 2),
    placements,
    rows: rowHeights.length,
    scale,
    overflow: false,
  };
}

/**
 * 主入口：按 scaleSteps 依次尝试，直到宽高都不超过 maxEdge。
 * 全部超限则返回最小缩放的排版并标记 overflow。
 */
export function layoutSheet(images: StitchImage[], options: StitchOptions): StitchLayout {
  const sorted = sortImages(images);
  const steps = STITCH_DEFAULTS.scaleSteps;

  let last: StitchLayout | null = null;
  for (const scale of steps) {
    const layout =
      options.mode === 'grid'
        ? layoutGrid(sorted, options, scale)
        : layoutOnce(sorted, options, scale);
    if (layout.width <= options.maxEdge && layout.height <= options.maxEdge) {
      return layout;
    }
    last = layout;
  }

  return { ...(last as StitchLayout), overflow: true };
}

/** 预览降采样：返回预览画布尺寸，最长边不超过 previewMax。 */
export function previewScale(
  layout: { width: number; height: number },
  previewMax: number,
): number {
  const longest = Math.max(layout.width, layout.height);
  if (longest <= previewMax) return 1;
  return previewMax / longest;
}
