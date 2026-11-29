import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Radio,
  RadioGroup,
  Select,
  Slider,
  Spinner,
  Switch,
} from '@fluentui/react-components';
import {
  AddRegular,
  ArrowDownloadRegular,
  DeleteRegular,
  FolderOpenRegular,
  ImageStackRegular,
  ZoomInRegular,
} from '@fluentui/react-icons';

import type { ToolPageProps } from '../types';
import { EmptyState, Notice, SettingsCard, SettingsRow } from '../../components/ui';
import { formatBytes } from '../../core/format';
import { loadProcessingDefaults } from '../../core/settings';
import { collectImagesFromDirectory, pickDirectory } from '../../core/image/output';
import {
  STITCH_DEFAULTS,
  layoutSheet,
  type GroupMode,
  type StitchImage,
  type StitchLayout,
} from '../../core/stitch/layout';

interface StitchItem extends StitchImage {
  file: File;
  url: string;
  /** 已解码的图片元素，供预览与导出复用 */
  image?: HTMLImageElement;
  error?: string;
}

type BackgroundKey = 'dark' | 'light' | 'transparent';

const BACKGROUNDS: Record<BackgroundKey, { bg: string; cell: string; label: string; border: string }> = {
  dark: {
    bg: STITCH_DEFAULTS.background,
    cell: STITCH_DEFAULTS.cellBackground,
    label: STITCH_DEFAULTS.labelColor,
    border: STITCH_DEFAULTS.borderColor,
  },
  light: { bg: '#eeeeee', cell: '#ffffff', label: 'rgba(0,0,0,.88)', border: '#f0f0f0' },
  transparent: { bg: 'transparent', cell: 'transparent', label: '#ffffff', border: '#434343' },
};

export default function ImageStitcherPage({ setStatus, registerCommands, onNotify }: ToolPageProps) {
  const defaults = useMemo(() => loadProcessingDefaults(), []);

  const [items, setItems] = useState<StitchItem[]>([]);
  const [mode, setMode] = useState<GroupMode>('by-height');
  const [gap, setGap] = useState<number>(STITCH_DEFAULTS.gap);
  const [margin, setMargin] = useState<number>(STITCH_DEFAULTS.margin);
  const [showLabels, setShowLabels] = useState(true);
  const [background, setBackground] = useState<BackgroundKey>('dark');
  const [maxEdge, setMaxEdge] = useState(defaults.stitchMaxEdge);
  const [quality, setQuality] = useState(0.9);
  const [columns, setColumns] = useState(3);
  const [layout, setLayout] = useState<StitchLayout | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [fileName, setFileName] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const dragIndex = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  const palette = BACKGROUNDS[background];

  /* ── 添加 / 移除 ──────────────────────────────────────────── */

  const addFiles = useCallback(
    async (fileList: File[]) => {
      const images = fileList.filter(
        (file) => file.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(file.name),
      );
      if (images.length === 0) {
        onNotify('没有可用的图片（支持 JPG / PNG / WebP）', 'warning');
        return;
      }

      const loaded: StitchItem[] = [];
      for (const file of images) {
        const id = `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 8)}`;
        const url = URL.createObjectURL(file);
        const image = await loadImage(url);
        if (image) {
          loaded.push({
            id,
            name: file.name,
            width: image.naturalWidth,
            height: image.naturalHeight,
            file,
            url,
            image,
          });
        } else {
          loaded.push({
            id,
            name: file.name,
            width: 1,
            height: 1,
            file,
            url: '',
            error: '无法解码',
          });
          URL.revokeObjectURL(url);
        }
      }

      setItems((prev) => [...prev, ...loaded]);
      if (!fileName && loaded[0]) {
        setFileName(`${baseName(loaded[0].name)}_preview.jpg`);
      }
      onNotify(`已添加 ${loaded.length} 张图片`, 'success');
    },
    [fileName, onNotify],
  );

  const removeAt = useCallback((id: string) => {
    setItems((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.url) URL.revokeObjectURL(target.url);
      return prev.filter((item) => item.id !== id);
    });
  }, []);

  const clearAll = useCallback(() => {
    setItems((prev) => {
      prev.forEach((item) => item.url && URL.revokeObjectURL(item.url));
      return [];
    });
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setLayout(null);
  }, []);

  /** 选择文件夹：优先目录选择器，回退到 webkitdirectory 输入框 */
  const onPickFolder = useCallback(async () => {
    const dir = await pickDirectory();
    if (dir) {
      const files = await collectImagesFromDirectory(dir);
      if (files.length === 0) {
        onNotify('该文件夹内没有图片', 'warning');
        return;
      }
      await addFiles(files);
      return;
    }
    folderInputRef.current?.click();
  }, [addFiles, onNotify]);

  /* ── 整页拖入 ─────────────────────────────────────────────── */

  useEffect(() => {
    let depth = 0;
    const hasFiles = (event: DragEvent) => Boolean(event.dataTransfer?.types?.includes("Files"));
    const onEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth += 1;
      setDragActive(true);
    };
    const onLeave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragActive(false);
    };
    const onOver = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault();
    };
    const onDrop = (event: DragEvent) => {
      depth = 0;
      setDragActive(false);
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      void addFiles(Array.from(event.dataTransfer.files));
    };
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [addFiles]);

  /* ── 拖拽排序 ─────────────────────────────────────────────── */

  const onStripDrop = useCallback((targetIndex: number) => {
    const from = dragIndex.current;
    dragIndex.current = null;
    setDragOver(null);
    if (from === null || from === targetIndex) return;
    setItems((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
  }, []);

  /* ── 排版与预览 ───────────────────────────────────────────── */

  const stitchOptions = useMemo(
    () => ({
      gap,
      margin,
      showLabels,
      labelHeight: STITCH_DEFAULTS.labelHeight,
      maxEdge,
      mode,
      columns,
    }),
    [gap, margin, showLabels, maxEdge, mode, columns],
  );

  const validItems = useMemo(() => items.filter((item) => !item.error), [items]);

  const handleLayout = useCallback(() => {
    if (validItems.length === 0) {
      setLayout(null);
      return;
    }
    const next = layoutSheet(validItems, stitchOptions);
    setLayout(next);
    setStatus(
      `输出 ${next.width} × ${next.height}${next.scale < 1 ? ` · 缩放 ${Math.round(next.scale * 100)}%` : ''}${
        next.overflow ? ' · 超出上限' : ''
      }`,
    );
  }, [validItems, stitchOptions, setStatus]);

  useEffect(() => {
    const timer = setTimeout(handleLayout, 300);
    return () => clearTimeout(timer);
  }, [handleLayout]);

  /* ── 渲染预览 ─────────────────────────────────────────────── */

  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;

    const render = async () => {
      if (!layout || validItems.length === 0) {
        setPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return null;
        });
        return;
      }
      setRendering(true);
      try {
        // 全分辨率渲染：预览即最终产物，右键保存/查看得到的就是导出尺寸
        const canvas = renderSheet(layout, validItems, { showLabels, palette });
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", 0.92),
        );
        // 立即释放画布像素，避免大图占显存
        canvas.width = 0;
        canvas.height = 0;
        if (cancelled) return;
        if (blob) {
          createdUrl = URL.createObjectURL(blob);
          setPreviewUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return createdUrl as string;
          });
        }
      } catch (error) {
        if (!cancelled) {
          onNotify(error instanceof Error ? error.message : "预览生成失败", "error");
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    };

    void render();
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [layout, validItems, palette, showLabels, onNotify]);

  /* ── 导出 ─────────────────────────────────────────────────── */

  const exportImage = useCallback(async () => {
    if (!layout || validItems.length === 0) {
      onNotify('请先添加图片', 'warning');
      return;
    }
    setBusy(true);
    try {
      // 与预览完全相同的渲染路径，保证导出与所见一致
      const canvas = renderSheet(layout, validItems, { showLabels, palette });
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", quality),
      );
      // 释放画布像素
      canvas.width = 0;
      canvas.height = 0;
      if (!blob) throw new Error('导出失败');
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName || `${baseName(validItems[0].name)}_preview.jpg`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      onNotify(`已导出 ${layout.width} × ${layout.height}（${formatBytes(blob.size)}）`, 'success');
    } catch (error) {
      onNotify(error instanceof Error ? error.message : '导出失败', 'error');
    } finally {
      setBusy(false);
    }
  }, [layout, validItems, palette, showLabels, quality, fileName, onNotify]);

  /* ── 命令栏与状态 ─────────────────────────────────────────── */

  useEffect(() => {
    registerCommands([
      {
        id: 'add',
        label: '添加图片',
        icon: AddRegular,
        appearance: 'primary',
        onClick: () => fileInputRef.current?.click(),
      },
      {
        id: 'export',
        label: '导出 JPG',
        icon: ArrowDownloadRegular,
        disabled: !layout || validItems.length === 0 || busy,
        onClick: () => void exportImage(),
      },
      {
        id: 'clear',
        label: '清空',
        icon: DeleteRegular,
        overflow: true,
        disabled: items.length === 0,
        onClick: clearAll,
      },
    ]);
  }, [registerCommands, layout, validItems.length, busy, items.length, exportImage, clearAll]);

  /* ── 渲染 ─────────────────────────────────────────────────── */

  const asidePanel = (
    <aside className="tb-page__aside">
      <SettingsCard title="排版">
        <Field label="分组方式">
          <Select
            value={mode}
            onChange={(_, data) => setMode(data.value as GroupMode)}
          >
            <option value="by-height">按图片高度分组（默认）</option>
            <option value="single-row">全部一行</option>
            <option value="grid">固定列数网格</option>
          </Select>
        </Field>
        {mode === 'grid' && (
          <Field label="列数">
            <Input
              type="number"
              min={1}
              max={10}
              value={String(columns)}
              onChange={(_, data) => setColumns(Math.max(1, Math.min(10, Number(data.value) || 3)))}
            />
          </Field>
        )}
        <SettingsRow label="间距" hint={`${gap}px`}>
          <Slider
            min={0}
            max={60}
            value={gap}
            onChange={(_, data) => setGap(data.value)}
            style={{ width: 130 }}
          />
        </SettingsRow>
        <SettingsRow label="外边距" hint={`${margin}px`}>
          <Slider
            min={0}
            max={80}
            value={margin}
            onChange={(_, data) => setMargin(data.value)}
            style={{ width: 130 }}
          />
        </SettingsRow>
        <SettingsRow label="显示文件名">
          <Switch checked={showLabels} onChange={(_, data) => setShowLabels(data.checked)} />
        </SettingsRow>
      </SettingsCard>

      <SettingsCard title="外观与限制">
        <Field label="背景">
          <RadioGroup
            value={background}
            onChange={(_, data) => setBackground(data.value as BackgroundKey)}
            layout="horizontal"
          >
            <Radio value="dark" label="深色" />
            <Radio value="light" label="浅色" />
            <Radio value="transparent" label="透明" />
          </RadioGroup>
        </Field>
        <Field label="最大边长" hint="超过时按 75% / 50% 自动降级">
          <Select value={String(maxEdge)} onChange={(_, data) => setMaxEdge(Number(data.value))}>
            <option value="4000">4000 px</option>
            <option value="6000">6000 px</option>
            <option value="8000">8000 px（默认）</option>
            <option value="12000">12000 px</option>
            <option value="16000">16000 px</option>
          </Select>
        </Field>
      </SettingsCard>

      <SettingsCard title="导出">
        <Field label="JPG 质量" hint={quality.toFixed(2)}>
          <Slider
            min={0.5}
            max={1}
            step={0.05}
            value={quality}
            onChange={(_, data) => setQuality(data.value)}
          />
        </Field>
        <Field label="文件名">
          <Input value={fileName} onChange={(_, data) => setFileName(data.value)} />
        </Field>
        <Button
          appearance="primary"
          icon={<ArrowDownloadRegular />}
          disabled={!layout || busy}
          onClick={() => void exportImage()}
          style={{ width: '100%' }}
        >
          {busy ? '正在导出…' : '导出 JPG'}
        </Button>
      </SettingsCard>
    </aside>
  );

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          if (event.target.files) void addFiles(Array.from(event.target.files));
          event.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        hidden
        webkitdirectory=""
        onChange={(event) => {
          if (event.target.files) void addFiles(Array.from(event.target.files));
          event.target.value = '';
        }}
      />

      {items.length === 0 ? (
        <div className="tb-page">
          <div className="tb-page__main">
            <div className="tb-surface">
              <div className="tb-surface__body" style={{ padding: 0 }}>
                <EmptyState
                  icon={<ImageStackRegular />}
                  title="把要拼接的图片拖到这里"
                  text="按图片高度自动分组换行，拼成一张长图。整页任意位置都可拖入图片或整个文件夹。默认间距 15px、外边距 15px、显示文件名标签，超出上限自动按 75% / 50% 缩放。"
                  actions={
                    <>
                      <Button appearance="primary" icon={<AddRegular />} onClick={() => fileInputRef.current?.click()}>
                        选择图片
                      </Button>
                      <Button icon={<FolderOpenRegular />} onClick={() => void onPickFolder()}>
                        选择文件夹
                      </Button>
                    </>
                  }
                />
              </div>
            </div>
          </div>
          {asidePanel}
        </div>
      ) : (
        <div className="tb-page">
          <div className="tb-page__main">
            {dragActive && (
              <Notice tone="info">松开即可加入拼接队列（支持整个文件夹）。</Notice>
            )}

            {items.some((item) => item.error) && (
              <Notice tone="warning">
                {items.filter((item) => item.error).length} 张图片无法解码，已跳过。请检查文件是否损坏。
              </Notice>
            )}

            {layout && (
              <div className="tb-surface">
                <div className="tb-surface__header">
                  <h2 className="tb-surface__title">
                    预览
                    <span className="tb-muted" style={{ fontWeight: 'normal' }}>
                      {layout.width} × {layout.height}
                      {layout.scale < 1 ? ` · 缩放 ${Math.round(layout.scale * 100)}%` : ''}
                    </span>
                  </h2>
                  <div className="tb-row">
                    {rendering && <Spinner size="extra-tiny" />}
                    <Button
                      size="small"
                      appearance="subtle"
                      icon={<ZoomInRegular />}
                      disabled={!previewUrl}
                      onClick={() => setViewerOpen(true)}
                    >
                      放大
                    </Button>
                  </div>
                </div>
                <div className="tb-surface__body">
                  {layout.overflow && (
                    <div style={{ marginBottom: 10 }}>
                      <Notice tone="danger">
                        即使按 50% 缩放仍超出 {maxEdge}px 上限。请降低最大边长、减少图片数量，或改用固定列数网格。
                      </Notice>
                    </div>
                  )}
                  <div className="tb-preview" data-checker={background === 'transparent' ? 'true' : undefined}>
                    {previewUrl ? (
                      <img src={previewUrl} alt={`拼接预览：${layout.width} × ${layout.height}`} />
                    ) : (
                      <span className="tb-muted">{rendering ? '正在生成预览…' : '暂无预览'}</span>
                    )}
                  </div>

                  <div className="tb-surface__header" style={{ borderTop: '1px solid var(--colorNeutralStroke2)', borderBottom: 'none', marginTop: 12 }}>
                    <h2 className="tb-surface__title">
                      图片顺序
                      <span className="tb-muted" style={{ fontWeight: 'normal' }}>
                        {items.length} 张 · 可拖动排序
                      </span>
                    </h2>
                    <span className="tb-muted">排序与分组方式会影响输出，导出前请确认顺序。</span>
                  </div>

                  <div className="tb-strip" role="list">
                    {items.map((item, index) => (
                    <div
                      key={item.id}
                      className="tb-strip__item"
                      role="listitem"
                      draggable
                      data-error={item.error ? 'true' : undefined}
                      data-dragging={dragOver === index ? 'true' : undefined}
                      onDragStart={() => {
                        dragIndex.current = index;
                      }}
                      onDragOver={(event) => {
                        event.preventDefault();
                        setDragOver(index);
                      }}
                      onDragLeave={() => setDragOver((prev) => (prev === index ? null : prev))}
                      onDrop={(event) => {
                        event.preventDefault();
                        onStripDrop(index);
                      }}
                      onDragEnd={() => {
                        dragIndex.current = null;
                        setDragOver(null);
                      }}
                    >
                      <span className="tb-strip__index">{index + 1}</span>
                      <Button
                        className="tb-strip__remove"
                        size="small"
                        appearance="subtle"
                        icon={<DeleteRegular />}
                        aria-label={`移除 ${item.name}`}
                        onClick={() => removeAt(item.id)}
                      />
                      {item.url ? (
                        <img className="tb-strip__thumb" src={item.url} alt={item.name} loading="lazy" />
                      ) : (
                        <div className="tb-strip__thumb" />
                      )}
                      <div className="tb-strip__label" title={`${item.name} · ${item.width}×${item.height}`}>
                        {item.name}
                      </div>
                    </div>
                  ))}
                  </div>
                </div>
              </div>
            )}
          </div>


        </div>
      )}

      <Dialog open={viewerOpen} onOpenChange={(_, data) => !data.open && setViewerOpen(false)}>
        <DialogSurface style={{ maxWidth: "96vw", width: "96vw" }}>
          <DialogBody>
            <DialogTitle>
              拼接预览 · 1:1
              {layout && (
                <span className="tb-muted" style={{ fontWeight: "normal", marginLeft: 8 }}>
                  {layout.width} × {layout.height}（原始像素）
                </span>
              )}
            </DialogTitle>
            <DialogContent>
              <PixelViewer src={previewUrl} width={layout?.width ?? 0} height={layout?.height ?? 0} />
              {layout && (
                <p className="tb-muted" style={{ marginTop: 8 }}>
                  按 1:1 显示，鼠标在图上移动可平移查看细节。图片像素尺寸即最终导出尺寸（
                  {layout.width} × {layout.height}）。
                </p>
              )}
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" onClick={() => setViewerOpen(false)}>
                关闭
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  );
}

/**
 * 统一的排版渲染：预览与导出共用，保证所见即所得。
 * 以全分辨率绘制（layout 尺寸即最终产物尺寸），缩放只在显示层做。
 */
function renderSheet(
  layout: StitchLayout,
  items: StitchItem[],
  options: {
    showLabels: boolean;
    palette: { bg: string; cell: string; label: string; border: string };
  },
): HTMLCanvasElement {
  const { showLabels, palette } = options;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, layout.width);
  canvas.height = Math.max(1, layout.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布');

  if (palette.bg !== 'transparent') {
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const byId = new Map(items.map((item) => [item.id, item]));

  for (const placement of layout.placements) {
    const item = byId.get(placement.id);
    if (!item) continue;
    const { x, y, width: w, height: h } = placement;

    if (showLabels) {
      const labelH = STITCH_DEFAULTS.labelHeight;
      ctx.fillStyle = palette.cell;
      ctx.fillRect(x, y, w, labelH);
      ctx.fillStyle = palette.label;
      ctx.font = `${STITCH_DEFAULTS.labelFontSize}px "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, labelH);
      ctx.clip();
      ctx.fillText(item.name, x + 4, y + labelH / 2);
      ctx.restore();
      drawItem(ctx, item, x, y + labelH, w, h - labelH);
    } else {
      drawItem(ctx, item, x, y, w, h);
    }

    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  }

  return canvas;
}

function drawItem(
  ctx: CanvasRenderingContext2D,
  item: StitchItem,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  if (item.image) {
    ctx.drawImage(item.image, x, y, w, h);
    return;
  }
  ctx.fillStyle = 'rgba(128,128,128,.18)';
  ctx.fillRect(x, y, w, h);
}

/** 加载图片并返回可用于 canvas 的 HTMLImageElement。 */
function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

/**
 * 1:1 像素查看器：按原始像素渲染，鼠标在容器内移动时平移图片，
 * 便于逐像素确认拼接结果（而不是把整张图缩放到窗口里）。
 */
function PixelViewer({
  src,
  width,
  height,
}: {
  src: string | null;
  width: number;
  height: number;
}) {
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const onMove = (event: React.MouseEvent<HTMLDivElement>) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    // 鼠标在视口内的相对位置（0–1）
    const px = (event.clientX - rect.left) / rect.width;
    const py = (event.clientY - rect.top) / rect.height;
    // 可滚动余量
    const maxScrollX = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    const maxScrollY = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
    viewport.scrollLeft = px * maxScrollX;
    viewport.scrollTop = py * maxScrollY;
  };

  if (!src) {
    return (
      <div className="tb-pixelviewer tb-pixelviewer--empty">
        <span className="tb-muted">暂无预览</span>
      </div>
    );
  }

  return (
    <div className="tb-pixelviewer" ref={viewportRef} onMouseMove={onMove}>
      <img
        src={src}
        alt={`拼接结果 1:1 预览 ${width} × ${height}`}
        width={width || undefined}
        height={height || undefined}
        draggable={false}
      />
    </div>
  );
}
