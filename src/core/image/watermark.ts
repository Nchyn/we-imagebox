/**
 * 水印合成：文字 / 图片水印绘制到画布（含 正常 / 重复 / 比例 三种模式）。
 * 依赖 Canvas 2D，不依赖 React —— 供工具页与未来桌面壳复用。
 */

export type WatermarkMode = 'normal' | 'repeat' | 'ratio';

export type WatermarkPosition =
  | 'top-left'
  | 'top'
  | 'top-right'
  | 'left'
  | 'center'
  | 'right'
  | 'bottom-left'
  | 'bottom'
  | 'bottom-right';

export interface WatermarkStamp {
  kind: 'text' | 'image';
  mode: WatermarkMode;
  position: WatermarkPosition;
  /**
   * 自由坐标（0~1，相对画布宽高的左上角）。设置后优先于 position，
   * 用于画布拖拽定位；未设置时回落到 position 九宫格。
   */
  x?: number;
  y?: number;
  /** 0-100（百分比） */
  opacity: number;
  /** 角度，顺时针 */
  rotation: number;
  /** repeat 模式：平铺间距（px） */
  repeatGap: number;
  /** ratio 模式：水印宽度占画布宽度的百分比 */
  ratioWidthPct: number;
  /** 文字水印参数 */
  content?: string;
  fontFamily?: string;
  fontSize?: number;
  color?: string;
  /** 图片水印参数（已解码的可绘制源与原始尺寸） */
  image?: CanvasImageSource;
  imageWidth?: number;
  imageHeight?: number;
}

const STAMP_MARGIN = 10;
/** 九宫格吸附时相对画布的边距比例 */
export const GRID_INSET_RATIO = 0.05;

/**
 * 九宫格枚举 → 归一化坐标（水印左上角在画布中的比例位置）。
 * 用于「旧配置迁移」与「点击九宫格吸附」。
 */
export function positionToNormalized(position: WatermarkPosition): { x: number; y: number } {
  const inset = GRID_INSET_RATIO;
  const center = 0.5;
  let x = center;
  let y = center;
  if (position.includes('left')) x = inset;
  else if (position.includes('right')) x = 1 - inset;
  if (position.includes('top')) y = inset;
  else if (position.includes('bottom')) y = 1 - inset;
  return { x, y };
}

/**
 * 归一化坐标 → 最接近的九宫格枚举（保存时写回，供降级使用）。
 */
export function normalizedToPosition(x: number, y: number): WatermarkPosition {
  const third = 1 / 3;
  const col = x < third ? 'left' : x > 1 - third ? 'right' : 'center';
  const row = y < third ? 'top' : y > 1 - third ? 'bottom' : 'center';
  if (row === 'center' && col === 'center') return 'center';
  if (row === 'center') return col;
  if (col === 'center') return row;
  return `${row}-${col}` as WatermarkPosition;
}


interface StampBox {
  width: number;
  height: number;
  /** 以左上角为原点的落点 */
  x: number;
  y: number;
}

function measureNatural(stamp: WatermarkStamp, ctx: CanvasRenderingContext2D): { width: number; height: number } {
  if (stamp.kind === 'image') {
    return { width: stamp.imageWidth ?? 0, height: stamp.imageHeight ?? 0 };
  }
  ctx.font = `${stamp.fontSize ?? 48}px ${stamp.fontFamily ?? 'sans-serif'}`;
  const metrics = ctx.measureText(stamp.content ?? '');
  return { width: metrics.width, height: stamp.fontSize ?? 48 };
}

function placeInGrid(width: number, height: number, stampW: number, stampH: number, position: WatermarkPosition): { x: number; y: number } {
  const centerX = (width - stampW) / 2;
  const centerY = (height - stampH) / 2;
  let x = centerX;
  let y = centerY;
  if (position.includes('left')) x = STAMP_MARGIN;
  if (position.includes('right')) x = width - stampW - STAMP_MARGIN;
  if (position === 'top' || position === 'bottom') x = centerX;
  if (position.includes('top')) y = STAMP_MARGIN;
  if (position.includes('bottom')) y = height - stampH - STAMP_MARGIN;
  if (position === 'center') { x = centerX; y = centerY; }
  return { x: Math.max(0, x), y: Math.max(0, y) };
}

function drawStamp(
  ctx: CanvasRenderingContext2D,
  stamp: WatermarkStamp,
  box: StampBox,
): void {
  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0, stamp.opacity / 100));
  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;
  ctx.translate(centerX, centerY);
  if (stamp.rotation) ctx.rotate((stamp.rotation * Math.PI) / 180);

  if (stamp.kind === 'image' && stamp.image) {
    ctx.drawImage(stamp.image, -box.width / 2, -box.height / 2, box.width, box.height);
  } else {
    ctx.fillStyle = stamp.color ?? '#ffffff';
    ctx.textBaseline = 'top';
    ctx.font = `${stamp.fontSize ?? 48}px ${stamp.fontFamily ?? 'sans-serif'}`;
    ctx.fillText(stamp.content ?? '', -box.width / 2, -box.height / 2);
  }
  ctx.restore();
}

/** 计算实际绘制尺寸（ratio 模式按画布宽度缩放字号 / 图片）。 */
function resolveStampBox(
  ctx: CanvasRenderingContext2D,
  stamp: WatermarkStamp,
  canvasW: number,
  _canvasH: number,
): StampBox {
  const natural = measureNatural(stamp, ctx);
  if (stamp.mode === 'ratio' && natural.width > 0) {
    const scale = (canvasW * stamp.ratioWidthPct) / 100 / natural.width;
    return {
      width: Math.max(1, Math.round(natural.width * scale)),
      height: Math.max(1, Math.round(natural.height * scale)),
      x: 0,
      y: 0,
    };
  }
  return { width: natural.width, height: natural.height, x: 0, y: 0 };
}

/** 把一批水印绘制到画布上（调用方负责先画好底图）。 */
export function drawWatermarks(
  ctx: CanvasRenderingContext2D,
  canvasW: number,
  canvasH: number,
  stamps: readonly WatermarkStamp[],
): void {
  for (const stamp of stamps) {
    const box = resolveStampBox(ctx, stamp, canvasW, canvasH);
    if (box.width <= 0 || box.height <= 0) continue;

    if (stamp.mode === 'repeat') {
      const stepX = box.width + Math.max(8, stamp.repeatGap);
      const stepY = box.height + Math.max(8, stamp.repeatGap);
      const startX = -box.width;
      const startY = -box.height;
      for (let y = startY; y < canvasH + box.height; y += stepY) {
        for (let x = startX; x < canvasW + box.width; x += stepX) {
          drawStamp(ctx, stamp, { ...box, x, y });
        }
      }
      continue;
    }

    // 自由坐标优先（画布拖拽定位）；否则回落九宫格
    const placed =
      typeof stamp.x === 'number' && typeof stamp.y === 'number'
        ? {
            x: Math.max(0, Math.min(canvasW - box.width, stamp.x * canvasW)),
            y: Math.max(0, Math.min(canvasH - box.height, stamp.y * canvasH)),
          }
        : placeInGrid(canvasW, canvasH, box.width, box.height, stamp.position);
    drawStamp(ctx, stamp, { ...box, ...placed });
  }
}

/* ── 画布交互：包围框与命中检测（纯几何，供编辑器使用） ───────── */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 手柄位置：四角 + 四边中点 + 旋转手柄 */
export type HandleId =
  | 'nw' | 'n' | 'ne'
  | 'w'  | 'e'
  | 'sw' | 's' | 'se'
  | 'rotate';

export interface Handle {
  id: HandleId;
  x: number;
  y: number;
}

/** 手柄边长（画布像素） */
export const HANDLE_SIZE = 9;
/** 旋转手柄与包围框的距离 */
export const ROTATE_OFFSET = 26;

/** 计算包围框的 8 个缩放手柄 + 1 个旋转手柄的中心点。 */
export function handlePositions(rect: Rect): Handle[] {
  const { x, y, width, height } = rect;
  const midX = x + width / 2;
  const midY = y + height / 2;
  const right = x + width;
  const bottom = y + height;
  return [
    { id: 'nw', x, y },
    { id: 'n', x: midX, y },
    { id: 'ne', x: right, y },
    { id: 'w', x, y: midY },
    { id: 'e', x: right, y: midY },
    { id: 'sw', x, y: bottom },
    { id: 's', x: midX, y: bottom },
    { id: 'se', x: right, y: bottom },
    { id: 'rotate', x: midX, y: y - ROTATE_OFFSET },
  ];
}

/** 点是否落在某个手柄上（带容差）。 */
export function hitHandle(rect: Rect, px: number, py: number, tolerance = HANDLE_SIZE): HandleId | null {
  const half = Math.max(tolerance, HANDLE_SIZE) / 2 + 2;
  for (const handle of handlePositions(rect)) {
    if (Math.abs(px - handle.x) <= half && Math.abs(py - handle.y) <= half) {
      return handle.id;
    }
  }
  return null;
}

/** 点是否落在包围框内部（用于拖拽移动）。 */
export function hitRect(rect: Rect, px: number, py: number): boolean {
  return (
    px >= rect.x &&
    px <= rect.x + rect.width &&
    py >= rect.y &&
    py <= rect.y + rect.height
  );
}

/**
 * 拖拽缩放：根据手柄与指针位移算出新矩形。
 * 角点等比（aspect 锁定），边中点只改单轴；按 Alt 时以中心为基准。
 */
export function resizeRect(
  start: Rect,
  handle: HandleId,
  dx: number,
  dy: number,
  options: { keepAspect: boolean; fromCenter: boolean },
): Rect {
  if (handle === 'rotate') return start;

  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;

  const affectsX = handle.includes('w') || handle.includes('e');
  const affectsY = handle.includes('n') || handle.includes('s');

  if (affectsX) {
    if (handle.includes('w')) left += dx;
    if (handle.includes('e')) right += dx;
  }
  if (affectsY) {
    if (handle.includes('n')) top += dy;
    if (handle.includes('s')) bottom += dy;
  }

  // 角点等比：以主位移轴为基准，另一轴按原比例跟随
  if (options.keepAspect && affectsX && affectsY && start.width > 0 && start.height > 0) {
    const aspect = start.width / start.height;
    const newW = right - left;
    const newH = bottom - top;
    // 取变化更显著的一轴作为主导
    if (Math.abs(newW - start.width) >= Math.abs(newH - start.height)) {
      const targetH = newW / aspect;
      if (handle.includes('n')) top = bottom - targetH;
      else bottom = top + targetH;
    } else {
      const targetW = newH * aspect;
      if (handle.includes('w')) left = right - targetW;
      else right = left + targetW;
    }
  }

  // 以中心为基准：对称扩展
  if (options.fromCenter) {
    const cx = start.x + start.width / 2;
    const cy = start.y + start.height / 2;
    const halfW = Math.max(Math.abs(right - left), 4) / 2;
    const halfH = Math.max(Math.abs(bottom - top), 4) / 2;
    left = cx - halfW;
    right = cx + halfW;
    top = cy - halfH;
    bottom = cy + halfH;
  }

  // 防止翻转成负尺寸
  if (right - left < 2) {
    if (handle.includes('w')) left = right - 2;
    else right = left + 2;
  }
  if (bottom - top < 2) {
    if (handle.includes('n')) top = bottom - 2;
    else bottom = top + 2;
  }

  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * 把水印左上角的归一化坐标收敛到「不超出画布」的范围。
 * 渲染器与编辑器包围框必须用同一套收敛，否则文字被夹在画布内、
 * 手柄却画到画布外（表现为控件与文字脱离）。
 */
export function clampOriginNormalized(
  x: number,
  y: number,
  canvasWidth: number,
  canvasHeight: number,
  stampWidth: number,
  stampHeight: number,
): { x: number; y: number } {
  const maxX = Math.max(0, 1 - stampWidth / Math.max(1, canvasWidth));
  const maxY = Math.max(0, 1 - stampHeight / Math.max(1, canvasHeight));
  return {
    x: Math.max(0, Math.min(maxX, x)),
    y: Math.max(0, Math.min(maxY, y)),
  };
}

/**
 * 九宫格吸附：把水印的对应角/边/中心对齐到锚点（含 5% 内边距），
 * 再收敛进画布。position 表示「水印该侧的边缘贴哪里」，
 * 因此右下角吸附后包围框会紧贴文字，而不是以左上角对齐。
 */
export function snapOriginForPosition(
  position: WatermarkPosition,
  canvasWidth: number,
  canvasHeight: number,
  stampWidth: number,
  stampHeight: number,
): { x: number; y: number } {
  const anchor = positionToNormalized(position);
  const ax = anchor.x * canvasWidth;
  const ay = anchor.y * canvasHeight;

  const left = position.includes('left')
    ? ax
    : position.includes('right')
      ? ax - stampWidth
      : ax - stampWidth / 2;
  const top = position.includes('top')
    ? ay
    : position.includes('bottom')
      ? ay - stampHeight
      : ay - stampHeight / 2;

  return clampOriginNormalized(
    left / canvasWidth,
    top / canvasHeight,
    canvasWidth,
    canvasHeight,
    stampWidth,
    stampHeight,
  );
}
