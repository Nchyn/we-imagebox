import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Input,
  Slider,
} from '@fluentui/react-components';
import { ImageRegular, TextFontSizeRegular } from '@fluentui/react-icons';

import { NumberField } from '../../components/ui';

import {
  drawWatermarks,
  handlePositions,
  HANDLE_SIZE,
  hitHandle,
  hitRect,
  normalizedToPosition,
  clampOriginNormalized,
  positionToNormalized,
  resizeRect,
  snapOriginForPosition,
  type HandleId,
  type Rect,
  type WatermarkMode,
  type WatermarkPosition,
} from '../../core/image/watermark';
import type { ImageWatermarkPref, TextWatermarkPref, WatermarkPref } from './preferences';

export interface WatermarkDialogProps {
  open: boolean;
  initial: WatermarkPref | null;
  /** 新增时的默认类型（添加图片=image / 添加文字=text） */
  initialKind?: 'text' | 'image';
  /** 预览底图（取队列首图），无则用内置示例 */
  sampleImage: HTMLImageElement | null;
  /** 同屏其它水印（以半透明作背景参考，不可选中） */
  others?: WatermarkPref[];
  onClose: () => void;
  onSave: (pref: WatermarkPref) => void;
}

const MODES: { id: WatermarkMode; label: string }[] = [
  { id: 'normal', label: '正常' },
  { id: 'repeat', label: '重复' },
  { id: 'ratio', label: '比例' },
];

const POSITIONS: WatermarkPosition[] = [
  'top-left', 'top', 'top-right',
  'left', 'center', 'right',
  'bottom-left', 'bottom', 'bottom-right',
];

const newId = (): string => `wm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

interface Draft {
  id: string;
  kind: 'text' | 'image';
  // 文字
  content: string;
  fontFamily: string;
  fontSize: number;
  color: string;
  // 图片
  name: string;
  dataUrl: string;
  imageEl: HTMLImageElement | null;
  // 通用
  mode: WatermarkMode;
  position: WatermarkPosition;
  /** 归一化自由坐标 */
  x: number;
  y: number;
  /** 图片水印缩放百分比（文字水印以字号表达） */
  scale: number;
  opacity: number;
  rotation: number;
  repeatGap: number;
  ratioWidthPct: number;
}

function draftFrom(initial: WatermarkPref | null, kind: 'text' | 'image'): Draft {
  if (initial) {
    // 旧配置无 x/y 时按 position 枚举映射（视觉与旧行为一致）
    const fallback = positionToNormalized(initial.position);
    return {
      id: initial.id,
      kind: initial.kind,
      content: initial.kind === 'text' ? initial.content : '',
      fontFamily: initial.kind === 'text' ? initial.fontFamily : 'Segoe UI',
      fontSize: initial.kind === 'text' ? initial.fontSize : 48,
      color: initial.kind === 'text' ? initial.color : '#ffffff',
      name: initial.kind === 'image' ? initial.name : '',
      dataUrl: initial.kind === 'image' ? initial.dataUrl : '',
      imageEl: null,
      scale: initial.kind === 'image' ? initial.scale : 100,
      mode: initial.mode,
      position: initial.position,
      x: initial.x ?? fallback.x,
      y: initial.y ?? fallback.y,
      opacity: initial.opacity,
      rotation: initial.rotation,
      repeatGap: initial.repeatGap,
      ratioWidthPct: initial.ratioWidthPct,
    };
  }
  return {
    id: newId(),
    kind,
    content: '水印文字',
    fontFamily: 'Segoe UI',
    fontSize: 48,
    color: '#ffffff',
    name: '',
    dataUrl: '',
    imageEl: null,
    scale: 100,
    mode: 'normal',
    position: 'bottom-right',
    // 占位：打开后按水印实际尺寸用 snapOriginForPosition 重新吸附到右下
    x: 0.5,
    y: 0.5,
    opacity: 80,
    rotation: 0,
    repeatGap: 40,
    ratioWidthPct: 30,
  };
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = dataUrl;
  });
}

type DragMode =
  | { type: 'move'; startX: number; startY: number; originX: number; originY: number }
  | { type: 'resize'; startX: number; startY: number; handle: HandleId; startRect: Rect; startScale: number; startFont: number }
  | { type: 'rotate'; centerX: number; centerY: number; startAngle: number; startRotation: number };

export function WatermarkDialog({ open, initial, initialKind = 'text', sampleImage, others = [], onClose, onSave }: WatermarkDialogProps) {
  const [draft, setDraft] = useState<Draft>(() => draftFrom(initial, initialKind));
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const sampleRef = useRef<HTMLImageElement | null>(sampleImage);
  const dragRef = useRef<DragMode | null>(null);
  const rafRef = useRef(0);
  /** 画布显示尺寸（CSS 像素），由容器宽度决定 */
  const [view, setView] = useState({ width: 560, height: 315 });

  // 打开时重置草稿并解码图片水印
  useEffect(() => {
    if (!open) return;
    const next = draftFrom(initial, initial?.kind ?? initialKind);

    /** 新建水印：量出实际尺寸后按 bottom-right 边对齐吸附 */
    const snapNew = async (draftState: Draft): Promise<void> => {
      if (initial) return; // 编辑已有水印时保留其坐标
      const canvas = canvasRef.current;
      const W = canvas?.width ?? view.width;
      const H = canvas?.height ?? view.height;
      if (!W || !H) return;
      const ctx = canvas?.getContext('2d');
      let w = 0;
      let h = 0;
      if (draftState.kind === 'text' && ctx) {
        ctx.font = `${draftState.fontSize}px ${draftState.fontFamily}`;
        w = ctx.measureText(draftState.content).width;
        h = draftState.fontSize;
      } else if (draftState.imageEl) {
        w = (draftState.imageEl.naturalWidth * draftState.scale) / 100;
        h = (draftState.imageEl.naturalHeight * draftState.scale) / 100;
      }
      if (w <= 0 || h <= 0) return;
      const snapped = snapOriginForPosition(draftState.position, W, H, w, h);
      setDraft((prev) => ({ ...prev, ...snapped }));
    };

    if (next.dataUrl) {
      void loadImage(next.dataUrl)
        .then((el) => {
          next.imageEl = el;
          setDraft(next);
          void snapNew(next);
        })
        .catch(() => setDraft(next));
    } else {
      setDraft(next);
      // 等画布尺寸就绪（下一帧）再量测吸附
      requestAnimationFrame(() => {
        void snapNew(next);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial, initialKind]);

  const patch = useCallback((changes: Partial<Draft>) => {
    setDraft((prev) => ({ ...prev, ...changes }));
  }, []);

  // 容器自适应：按容器宽度决定画布尺寸，保持图片真实比例
  useEffect(() => {
    if (!open) return;
    const compute = (): void => {
      const el = wrapRef.current;
      if (!el) return;
      const avail = Math.max(280, el.clientWidth);
      const img = sampleRef.current;
      const ratio = img && img.naturalWidth > 0 ? img.naturalHeight / img.naturalWidth : 9 / 16;
      const width = Math.min(640, avail);
      setView({ width, height: Math.round(width * ratio) });
    };
    compute();
    const ro = new ResizeObserver(compute);
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [open]);

  /* ── 绘制 ─────────────────────────────────────────────── */

  const buildStamp = useCallback((d: Draft) => {
    if (d.kind === 'text') {
      return {
        kind: 'text' as const,
        content: d.content,
        fontFamily: d.fontFamily,
        fontSize: d.fontSize,
        color: d.color,
        opacity: d.opacity,
        rotation: d.rotation,
        mode: d.mode,
        position: d.position,
        x: d.x,
        y: d.y,
        repeatGap: d.repeatGap,
        ratioWidthPct: d.ratioWidthPct,
      };
    }
    if (!d.imageEl) return null;
    return {
      kind: 'image' as const,
      image: d.imageEl,
      imageWidth: Math.round((d.imageEl.naturalWidth * d.scale) / 100),
      imageHeight: Math.round((d.imageEl.naturalHeight * d.scale) / 100),
      opacity: d.opacity,
      rotation: d.rotation,
      mode: d.mode,
      position: d.position,
      x: d.x,
      y: d.y,
      repeatGap: d.repeatGap,
      ratioWidthPct: d.ratioWidthPct,
    };
  }, []);

  /** 当前水印在画布上的包围框（用于画手柄） */
  const [, setBoundingBox] = useState<Rect | null>(null);
  /** 最新包围框（pointerdown 时 state 可能尚未提交，用 ref 保证可命中） */
  const bboxRef = useRef<Rect | null>(null);
  /** 当前水印的像素尺寸（供吸附按边对齐计算） */
  const boundingSizeRef = useRef({ width: 0, height: 0 });

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { width: W, height: H } = view;

    ctx.clearRect(0, 0, W, H);

    // 底图
    const img = sampleRef.current;
    if (img && img.naturalWidth > 0) {
      ctx.drawImage(img, 0, 0, W, H);
    } else {
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, '#3d3d3d');
      g.addColorStop(1, '#1f1f1f');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#525252';
      ctx.font = '14px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('示例图（16:9）', W / 2, H / 2);
      ctx.textAlign = 'start';
    }

    // 其它水印（50% 透明参考）
    const otherStamps = others
      .filter((o) => o.id !== draft.id)
      .map((o) => {
        if (o.kind === 'text') {
          const p = o.x !== undefined && o.y !== undefined ? { x: o.x, y: o.y } : positionToNormalized(o.position);
          return {
            kind: 'text' as const,
            content: o.content,
            fontFamily: o.fontFamily,
            fontSize: o.fontSize,
            color: o.color,
            opacity: o.opacity * 0.5,
            rotation: o.rotation,
            mode: o.mode,
            position: o.position,
            x: p.x,
            y: p.y,
            repeatGap: o.repeatGap,
            ratioWidthPct: o.ratioWidthPct,
          };
        }
        return null;
      })
      .filter((s): s is NonNullable<typeof s> => s !== null);
    if (otherStamps.length > 0) drawWatermarks(ctx, W, H, otherStamps);

    // 当前水印
    const stamp = buildStamp(draft);
    if (stamp) drawWatermarks(ctx, W, H, [stamp]);

    // 计算包围框（normal 模式才显示手柄）
    if (!stamp || draft.mode !== 'normal') {
      bboxRef.current = null;
      setBoundingBox(null);
      canvas.dataset.bbox = '';
      return;
    }
    // 量测：文字用 measureText，图片用缩放后尺寸
    let w = 0;
    let h = 0;
    if (draft.kind === 'text') {
      ctx.font = `${draft.fontSize}px ${draft.fontFamily}`;
      w = ctx.measureText(draft.content).width;
      h = draft.fontSize;
    } else if (draft.imageEl) {
      w = (draft.imageEl.naturalWidth * draft.scale) / 100;
      h = (draft.imageEl.naturalHeight * draft.scale) / 100;
    }
    if (w <= 0 || h <= 0) {
      setBoundingBox(null);
      return;
    }
    const clamped = clampOriginNormalized(draft.x, draft.y, W, H, w, h);
    const box: Rect = {
      x: clamped.x * W,
      y: clamped.y * H,
      width: w,
      height: h,
    };
    bboxRef.current = box;
    boundingSizeRef.current = { width: w, height: h };
    setBoundingBox(box);
    // 暴露包围框，便于自动化测试与调试定位手柄
    canvas.dataset.bbox = JSON.stringify(box);

    // 画包围框与手柄
    ctx.save();
    ctx.strokeStyle = '#1694c9';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(box.x, box.y, box.width, box.height);
    ctx.setLineDash([]);

    const handles = handlePositions(box);
    for (const handle of handles) {
      ctx.beginPath();
      if (handle.id === 'rotate') {
        ctx.moveTo(box.x + box.width / 2, box.y);
        ctx.lineTo(handle.x, handle.y);
        ctx.strokeStyle = '#1694c9';
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(handle.x, handle.y, HANDLE_SIZE / 2 + 1, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.rect(
          handle.x - HANDLE_SIZE / 2,
          handle.y - HANDLE_SIZE / 2,
          HANDLE_SIZE,
          HANDLE_SIZE,
        );
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }, [view, draft, others, buildStamp]);

  // 绘制（rAF 节流）
  useEffect(() => {
    if (!open) return;
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(rafRef.current);
  }, [open, paint]);

  /* ── 指针交互 ─────────────────────────────────────────── */

  const toLocal = (event: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const canvas = canvasRef.current as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * view.width,
      y: ((event.clientY - rect.top) / rect.height) * view.height,
    };
  };

  const interactive = draft.mode === 'normal';

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    const box = bboxRef.current;
    if (!interactive || !box) return;
    const { x, y } = toLocal(event);
    const handle = hitHandle(box, x, y);
    try {
      (event.currentTarget as HTMLCanvasElement).setPointerCapture(event.pointerId);
    } catch {
      /* 合成事件下可能失败，不影响后续 move/up */
    }

    if (handle === 'rotate') {
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      dragRef.current = {
        type: 'rotate',
        centerX: cx,
        centerY: cy,
        startAngle: Math.atan2(y - cy, x - cx),
        startRotation: draft.rotation,
      };
      return;
    }
    if (handle) {
      dragRef.current = {
        type: 'resize',
        startX: x,
        startY: y,
        handle,
        startRect: box,
        startScale: draft.scale,
        startFont: draft.fontSize,
      };
      return;
    }
    if (hitRect(box, x, y)) {
      dragRef.current = { type: 'move', startX: x, startY: y, originX: draft.x, originY: draft.y };
    }
    // 兜底：指针捕获不可用时靠窗口监听继续接收
    if (dragRef.current) {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const onMove = (ev: PointerEvent): void => {
        onPointerMove({
          clientX: ev.clientX,
          clientY: ev.clientY,
          altKey: ev.altKey,
          shiftKey: ev.shiftKey,
        } as unknown as React.PointerEvent<HTMLCanvasElement>);
      };
      const onUp = (): void => {
        endDrag();
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    const drag = dragRef.current;
    if (!drag) return;
    const { x, y } = toLocal(event);
    const { width: W, height: H } = view;

    if (drag.type === 'move') {
      const nx = drag.originX + (x - drag.startX) / W;
      const ny = drag.originY + (y - drag.startY) / H;
      patch({
        ...clampOriginNormalized(nx, ny, W, H, bboxRef.current?.width ?? 0, bboxRef.current?.height ?? 0),
      });
      return;
    }

    if (drag.type === 'resize') {
      const next = resizeRect(
        drag.startRect,
        drag.handle,
        x - drag.startX,
        y - drag.startY,
        { keepAspect: !event.altKey ? true : false, fromCenter: event.altKey },
      );
      const scaleRatio = drag.startRect.width > 0 ? next.width / drag.startRect.width : 1;
      if (draft.kind === 'image') {
        patch({
          scale: Math.max(5, Math.min(400, Math.round(drag.startScale * scaleRatio))),
          ...clampOriginNormalized(next.x / W, next.y / H, W, H, next.width, next.height),
        });
      } else {
        patch({
          fontSize: Math.max(8, Math.round(drag.startFont * scaleRatio)),
          ...clampOriginNormalized(next.x / W, next.y / H, W, H, next.width, next.height),
        });
      }
      return;
    }

    if (drag.type === 'rotate') {
      const angle = Math.atan2(y - drag.centerY, x - drag.centerX);
      let deg = drag.startRotation + ((angle - drag.startAngle) * 180) / Math.PI;
      if (event.shiftKey) deg = Math.round(deg / 15) * 15;
      deg = Math.max(-180, Math.min(180, deg));
      patch({ rotation: Math.round(deg) });
    }
  };

  const endDrag = (): void => {
    dragRef.current = null;
  };

  // 键盘微调
  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (!interactive) return;
    const step = event.shiftKey ? 10 / view.width : 1 / view.width;
    const stepY = event.shiftKey ? 10 / view.height : 1 / view.height;
    let handled = true;
    switch (event.key) {
      case 'ArrowLeft': patch({ x: Math.max(0, draft.x - step) }); break;
      case 'ArrowRight': patch({ x: Math.min(1, draft.x + step) }); break;
      case 'ArrowUp': patch({ y: Math.max(0, draft.y - stepY) }); break;
      case 'ArrowDown': patch({ y: Math.min(1, draft.y + stepY) }); break;
      default: handled = false;
    }
    if (handled) event.preventDefault();
  };

  const pickImage = useCallback((file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      void loadImage(dataUrl)
        .then((el) => patch({ dataUrl, imageEl: el, name: file.name, kind: 'image' }))
        .catch(() => undefined);
    };
    reader.readAsDataURL(file);
  }, [patch]);

  /* ── 保存 ─────────────────────────────────────────────── */

  const handleSave = useCallback(() => {
    // 保存时同时写 x/y 与最接近的 position（供降级）
    const position = normalizedToPosition(draft.x, draft.y);
    if (draft.kind === 'text') {
      const pref: TextWatermarkPref = {
        id: draft.id,
        kind: 'text',
        content: draft.content,
        fontFamily: draft.fontFamily,
        fontSize: draft.fontSize,
        color: draft.color,
        opacity: draft.opacity,
        rotation: draft.rotation,
        mode: draft.mode,
        position,
        x: draft.x,
        y: draft.y,
        repeatGap: draft.repeatGap,
        ratioWidthPct: draft.ratioWidthPct,
      };
      onSave(pref);
    } else {
      if (!draft.dataUrl) {
        onClose();
        return;
      }
      const pref: ImageWatermarkPref = {
        id: draft.id,
        kind: 'image',
        name: draft.name || 'logo',
        dataUrl: draft.dataUrl,
        scale: draft.scale,
        opacity: draft.opacity,
        rotation: draft.rotation,
        mode: draft.mode,
        position,
        x: draft.x,
        y: draft.y,
        repeatGap: draft.repeatGap,
        ratioWidthPct: draft.ratioWidthPct,
      };
      onSave(pref);
    }
    onClose();
  }, [draft, onClose, onSave]);

  return (
    <Dialog open={open} onOpenChange={(_, data) => { if (!data.open) onClose(); }}>
      <DialogSurface style={{ maxWidth: 760 }}>
        <DialogBody>
          <DialogTitle>水印编辑器</DialogTitle>
          <DialogContent className="ip-wm-dialog">
            <div ref={wrapRef} className="ip-wm-canvaswrap">
              <canvas
                ref={canvasRef}
                width={view.width}
                height={view.height}
                tabIndex={0}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onKeyDown={onKeyDown}
                className={interactive ? 'ip-wm-canvas' : 'ip-wm-canvas ip-wm-canvas--locked'}
                aria-label="水印画布：拖拽移动，角点等比缩放，边中点单轴缩放，顶部圆形手柄旋转"
              />
            </div>

            {!interactive && (
              <p className="ip-wm-lockhint">
                平铺 / 比例模式不支持自由定位，切回「正常」模式可拖拽。
              </p>
            )}

            <div className="ip-wm-kindrow">
              <Button
                appearance={draft.kind === 'text' ? 'primary' : 'secondary'}
                icon={<TextFontSizeRegular />}
                onClick={() => patch({ kind: 'text' })}
              >
                文字水印
              </Button>
              <Button
                appearance={draft.kind === 'image' ? 'primary' : 'secondary'}
                icon={<ImageRegular />}
                onClick={() => patch({ kind: 'image' })}
              >
                图片水印
              </Button>
              <span className="ip-wm-xy">
                位置 X {(draft.x * 100).toFixed(2)}% · Y {(draft.y * 100).toFixed(2)}%
              </span>
            </div>

            {/* 九宫格吸附 */}
            <div className="ip-wm-row">
              <span className="ip-wm-row__label">吸附</span>
              <div className="ip-wm-row__body">
                <div className="ip-posgrid">
                  {POSITIONS.map((position) => {
                    // 按「边/中心对齐」：右下角 = 水印右下边缘贴画布内边距
                    const size = boundingSizeRef.current;
                    const snapped = snapOriginForPosition(
                      position,
                      view.width,
                      view.height,
                      size.width,
                      size.height,
                    );
                    const active =
                      Math.abs(snapped.x - draft.x) < 0.005 && Math.abs(snapped.y - draft.y) < 0.005;
                    return (
                      <button
                        key={position}
                        type="button"
                        aria-label={position}
                        disabled={!interactive}
                        className={`ip-posbtn${active ? ' ip-posbtn--on' : ''}`}
                        aria-pressed={active}
                        onClick={() => patch({ position, ...snapped })}
                      >
                        {position === 'center' ? '·' : ''}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {draft.kind === 'text' ? (
              <div className="ip-wm-fields">
                <label className="ip-field">
                  <span className="ip-field__label">内容</span>
                  <Input value={draft.content} onChange={(_, data) => patch({ content: data.value })} />
                </label>
                <div className="ip-wm-fieldrow">
                  <label className="ip-field" style={{ width: 110 }}>
                    <span className="ip-field__label">字体大小</span>
                    <NumberField
                      value={draft.fontSize}
                      defaultValue={48}
                      ariaLabel="字体大小"
                      onCommit={(next) => patch({ fontSize: next })}
                    />
                  </label>
                  <label className="ip-field" style={{ width: 110 }}>
                    <span className="ip-field__label">颜色</span>
                    <input
                      type="color"
                      className="ip-color"
                      value={draft.color}
                      onChange={(event) => patch({ color: event.target.value })}
                    />
                  </label>
                  <label className="ip-field" style={{ flex: 1 }}>
                    <span className="ip-field__label">字体家族</span>
                    <Input value={draft.fontFamily} onChange={(_, data) => patch({ fontFamily: data.value })} />
                  </label>
                </div>
              </div>
            ) : (
              <div className="ip-wm-fields">
                <div className="ip-wm-fieldrow">
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) pickImage(file);
                      event.target.value = '';
                    }}
                    id="ip-wm-image-input"
                  />
                  <Button
                    appearance={draft.dataUrl ? 'primary' : 'secondary'}
                    icon={<ImageRegular />}
                    onClick={() => document.getElementById('ip-wm-image-input')?.click()}
                  >
                    {draft.dataUrl ? '更换 Logo 图片' : '选择 Logo 图片'}
                  </Button>
                  {draft.dataUrl && (
                    <label className="ip-field" style={{ width: 180 }}>
                      <span className="ip-field__label">缩放 {draft.scale}%</span>
                      <Slider
                        min={5}
                        max={400}
                        step={5}
                        value={draft.scale}
                        onChange={(_, data) => patch({ scale: data.value })}
                      />
                    </label>
                  )}
                </div>
              </div>
            )}

            <div className="ip-wm-fields">
              <div className="ip-wm-row">
                <span className="ip-wm-row__label">模式</span>
                <div className="ip-wm-row__body">
                  {MODES.map((mode) => (
                    <Button
                      key={mode.id}
                      size="small"
                      appearance={draft.mode === mode.id ? 'primary' : 'secondary'}
                      onClick={() => patch({ mode: mode.id })}
                    >
                      {mode.label}
                    </Button>
                  ))}
                </div>
              </div>

              {draft.mode === 'repeat' && (
                <label className="ip-field" style={{ width: 160 }}>
                  <span className="ip-field__label">平铺间距（px）</span>
                  <NumberField
                    min={8}
                    value={draft.repeatGap}
                    defaultValue={40}
                    ariaLabel="平铺间距"
                    onCommit={(next) => patch({ repeatGap: next })}
                  />
                </label>
              )}
              {draft.mode === 'ratio' && (
                <label className="ip-field" style={{ width: 220 }}>
                  <span className="ip-field__label">水印宽度占图宽 {draft.ratioWidthPct}%</span>
                  <Slider
                    min={5}
                    max={100}
                    step={5}
                    value={draft.ratioWidthPct}
                    onChange={(_, data) => patch({ ratioWidthPct: data.value })}
                  />
                </label>
              )}

              <div className="ip-wm-fieldrow">
                <label className="ip-field" style={{ width: 200 }}>
                  <span className="ip-field__label">不透明度 {draft.opacity}%</span>
                  <Slider
                    min={0}
                    max={100}
                    step={5}
                    value={draft.opacity}
                    onChange={(_, data) => patch({ opacity: data.value })}
                  />
                </label>
                <label className="ip-field" style={{ width: 130 }}>
                  <span className="ip-field__label">旋转（度）</span>
                  <NumberField
                    min={-180}
                    max={180}
                    value={draft.rotation}
                    defaultValue={0}
                    ariaLabel="旋转角度"
                    onCommit={(next) => patch({ rotation: next })}
                  />
                </label>
              </div>
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={onClose}>取消</Button>
            <Button appearance="primary" onClick={handleSave}>保存水印</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
