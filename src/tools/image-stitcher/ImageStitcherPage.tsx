import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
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
  Select,
  Slider,
  Spinner,
  Switch,
} from '@fluentui/react-components';
import {
  AddRegular,
  ArrowDownloadRegular,
  ArrowSyncRegular,
  ColorBackgroundRegular,
  DeleteRegular,
  FolderOpenRegular,
  ImageStackRegular,
  WeatherMoonRegular,
  WeatherSunnyRegular,
} from '@fluentui/react-icons';

import type { ToolPageProps } from '../types';
import { EmptyState, Notice, SettingsCard, SettingsRow } from '../../components/ui';
import { formatBytes } from '../../core/format';
import {
  loadProcessingDefaults,
  loadStitchBackground,
  loadStitchPreferences,
  saveStitchBackground,
  saveStitchPreferences,
  type StitchBackground,
} from '../../core/settings';
import { useThemePreference } from '../../app/ThemeProvider';
import {
  STITCH_DEFAULTS,
  layoutSheet,
  type GroupMode,
  type StitchImage,
  type StitchLayout,
} from '../../core/stitch/layout';
import { collectDroppedImages, isImageFile } from './dropEntries';
import {
  collectImagesFromHandle,
  filterImageFiles,
  pickImageDirectory,
} from './directoryInput';
import { fitToByteLimit } from './previewBudget';

interface StitchItem extends StitchImage {
  file: File;
  url: string;
  /** 已解码的图片元素，供预览与导出复用 */
  image?: HTMLImageElement;
  error?: string;
}

/** auto：跟随应用主题；transparent 不再提供 */
type BackgroundKey = StitchBackground;

/** 拖入落点：上 1/4 追加、下 3/4 整批替换 */
type DropZone = 'append' | 'replace';

/**
 * 剪贴板 PNG 流上限 20MB。
 * 浏览器右键「复制图片」一律重编码为 PNG，所以预览直接产出 PNG，
 * 量到的字节数就是最终能进剪贴板的那一份。
 */
const PNG_BYTES_LIMIT = 20 * 1024 * 1024;
/** 导出 JPG 的固定质量（滑条已移除） */
const EXPORT_QUALITY = 0.95;

/** 背景按钮的循环顺序 */
const BACKGROUND_CYCLE: BackgroundKey[] = ['dark', 'light', 'auto'];

const BACKGROUND_LABELS: Record<BackgroundKey, string> = {
  dark: '深色',
  light: '浅色',
  auto: '自动',
};

const BACKGROUND_ICONS: Record<BackgroundKey, ReactElement> = {
  dark: <WeatherMoonRegular />,
  light: <WeatherSunnyRegular />,
  auto: <ColorBackgroundRegular />,
};

function nextBackground(current: BackgroundKey): BackgroundKey {
  const index = BACKGROUND_CYCLE.indexOf(current);
  return BACKGROUND_CYCLE[(index + 1) % BACKGROUND_CYCLE.length];
}

const BACKGROUNDS: Record<Exclude<BackgroundKey, 'auto'>, { bg: string; cell: string; label: string; border: string }> = {
  dark: {
    bg: STITCH_DEFAULTS.background,
    cell: STITCH_DEFAULTS.cellBackground,
    label: STITCH_DEFAULTS.labelColor,
    border: STITCH_DEFAULTS.borderColor,
  },
  light: { bg: '#eeeeee', cell: '#ffffff', label: 'rgba(0,0,0,.88)', border: '#f0f0f0' },
};

export default function ImageStitcherPage({ setStatus, registerCommands, onNotify }: ToolPageProps) {
  const defaults = useMemo(() => loadProcessingDefaults(), []);
  /** 排版与背景都从本地恢复，刷新后保持上次的设置 */
  const prefs = useMemo(() => loadStitchPreferences(), []);
  const { resolved: themeName } = useThemePreference();
  /** ?autoDownload=0 时禁用全部导出入口，供自动化/测试使用 */
  const exportEnabled = useMemo(() => isAutoDownloadEnabled(), []);

  const [items, setItems] = useState<StitchItem[]>([]);
  const [mode, setMode] = useState<GroupMode>(prefs.mode);
  const [gap, setGap] = useState<number>(prefs.gap);
  const [margin, setMargin] = useState<number>(prefs.margin);
  const [showLabels, setShowLabels] = useState(prefs.showLabels);
  const [background, setBackground] = useState<BackgroundKey>(() => loadStitchBackground());
  /** 最大边长不再暴露给用户，内部固定沿用默认值兜底 */
  const maxEdge = defaults.stitchMaxEdge;
  const [columns, setColumns] = useState(prefs.columns);
  const [layout, setLayout] = useState<StitchLayout | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  /** 预览实际渲染出的尺寸（可能为压进 20MB 而缩小过） */
  const [previewSize, setPreviewSize] = useState<{ width: number; height: number } | null>(null);
  const [rendering, setRendering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [fileName, setFileName] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const [dragging, setDragging] = useState(false);
  const [dropZone, setDropZone] = useState<DropZone>('replace');
  const dropZoneRef = useRef<DropZone>('replace');

  /** 批次代号：替换整批时递增，丢弃仍在解码中的上一批结果 */
  const generationRef = useRef(0);
  const itemsRef = useRef<StitchItem[]>([]);
  itemsRef.current = items;

  /** 实际生效的背景：auto 跟随应用主题 */
  const resolvedBackground = background === 'auto' ? themeName : background;
  const palette = BACKGROUNDS[resolvedBackground];

  /* ── 参数偏好：改动即写盘，刷新后仍生效 ───────────────────── */

  const changeMode = useCallback((next: GroupMode) => {
    setMode(next);
    saveStitchPreferences({ mode: next });
  }, []);

  const changeGap = useCallback((next: number) => {
    setGap(next);
    saveStitchPreferences({ gap: next });
  }, []);

  const changeMargin = useCallback((next: number) => {
    setMargin(next);
    saveStitchPreferences({ margin: next });
  }, []);

  const changeShowLabels = useCallback((next: boolean) => {
    setShowLabels(next);
    saveStitchPreferences({ showLabels: next });
  }, []);

  const changeColumns = useCallback((next: number) => {
    const value = Math.max(1, Math.min(10, next || 3));
    setColumns(value);
    saveStitchPreferences({ columns: value });
  }, []);

  /* ── 导入 ─────────────────────────────────────────────────── */

  /**
   * 统一入口。replaceBatch 为 true 时先清空当前队列（拖入下 3/4 区），
   * 否则接到队尾（拖入上 1/4 区、按钮、文件夹选择）。
   */
  const applyBatch = useCallback(
    async (files: File[], replaceBatch: boolean) => {
      const images = files.filter(isImageFile);
      if (images.length === 0) {
        onNotify('没有可用的图片（支持 JPG / PNG / WebP）', 'warning');
        return;
      }

      const generation = generationRef.current + 1;
      generationRef.current = generation;

      const loaded = await decodeImages(images);
      // 解码期间又来了新的一批，本批作废
      if (generation !== generationRef.current) {
        loaded.forEach((item) => item.url && URL.revokeObjectURL(item.url));
        return;
      }
      const first = loaded.find((item) => !item.error);

      if (replaceBatch) {
        itemsRef.current.forEach((item) => item.url && URL.revokeObjectURL(item.url));
        setItems(loaded);
        setLayout(null);
        setPreviewSize(null);
        setPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return null;
        });
        if (first) setFileName(`${baseName(first.name)}_preview.jpg`);
        onNotify(`已替换为 ${loaded.length} 张图片`, 'success');
        return;
      }

      setItems((prev) => [...prev, ...loaded]);
      if (first) setFileName((prev) => prev || `${baseName(first.name)}_preview.jpg`);
      onNotify(`已追加 ${loaded.length} 张图片`, 'success');
    },
    [onNotify],
  );

  const clearAll = useCallback(() => {
    generationRef.current += 1;
    itemsRef.current.forEach((item) => item.url && URL.revokeObjectURL(item.url));
    setItems([]);
    setLayout(null);
    setPreviewSize(null);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, []);

  /** 选择文件夹：优先目录选择器，回退到 webkitdirectory 输入框 */
  const onPickFolder = useCallback(async () => {
    const dir = await pickImageDirectory();
    if (dir) {
      const files = await collectImagesFromHandle(dir);
      if (files.length === 0) {
        onNotify('该文件夹内没有图片', 'warning');
        return;
      }
      await applyBatch(files, false);
      return;
    }
    folderInputRef.current?.click();
  }, [applyBatch, onNotify]);

  /* ── 整页拖入：上 1/4 追加 / 下 3/4 替换 ──────────────────── */

  useEffect(() => {
    let depth = 0;
    const hasFiles = (event: DragEvent) => Boolean(event.dataTransfer?.types?.includes('Files'));

    const onEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth += 1;
      setDragging(true);
    };

    const onLeave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };

    const onOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      // 阻止默认行为，否则浏览器会用图片替换整页
      event.preventDefault();
      // 队列为空时整屏等价于追加，不需要分区
      if (itemsRef.current.length === 0) return;
      const zone: DropZone = event.clientY < window.innerHeight / 4 ? 'append' : 'replace';
      if (dropZoneRef.current !== zone) {
        dropZoneRef.current = zone;
        setDropZone(zone);
      }
    };

    const onDrop = (event: DragEvent) => {
      depth = 0;
      setDragging(false);
      const dataTransfer = event.dataTransfer;
      if (!dataTransfer) return;
      event.preventDefault();

      const zone: DropZone = itemsRef.current.length === 0 ? 'append' : dropZoneRef.current;
      void collectDroppedImages(dataTransfer)
        .then((list) => {
          if (list.length === 0) {
            onNotify('没有可用的图片（支持 JPG / PNG / WebP）', 'warning');
            return;
          }
          void applyBatch(list.map((entry) => entry.file), zone === 'replace');
        })
        .catch(() => onNotify('读取拖入的内容失败', 'error'));
    };

    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [applyBatch, onNotify]);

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
    // 尺寸交给 previewSize 那条 effect 输出，避免这里先报一个会变的数
  }, [validItems, stitchOptions]);

  useEffect(() => {
    const timer = setTimeout(handleLayout, 300);
    return () => clearTimeout(timer);
  }, [handleLayout]);

  /**
   * 状态栏跟随预览实际尺寸：压进 20MB 后的图会比排版尺寸小，
   * 两处显示不一致会让人误判导出大小。
   */
  useEffect(() => {
    if (!previewSize) return;
    setStatus(`输出 ${previewSize.width} × ${previewSize.height}`);
  }, [previewSize, setStatus]);

  /* ── 渲染预览 ─────────────────────────────────────────────── */

  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;

    const render = async () => {
      if (!layout || validItems.length === 0) {
        setPreviewSize(null);
        setPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return null;
        });
        return;
      }
      setRendering(true);
      try {
        // 预览产出 PNG：右键「复制图片」进剪贴板的就是 PNG 流，
        // 因此这里量到的字节数就是剪贴板实际大小，超过 20MB 等比收缩。
        const { blob, scale } = await renderPreviewPng(layout, validItems, {
          showLabels,
          palette,
          limit: PNG_BYTES_LIMIT,
        });
        if (cancelled) return;
        if (blob) {
          setPreviewSize({
            width: Math.max(1, Math.round(layout.width * scale)),
            height: Math.max(1, Math.round(layout.height * scale)),
          });
          createdUrl = URL.createObjectURL(blob);
          setPreviewUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return createdUrl as string;
          });
        }
      } catch (error) {
        if (!cancelled) {
          onNotify(error instanceof Error ? error.message : '预览生成失败', 'error');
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

  const canExport = Boolean(layout) && validItems.length > 0 && exportEnabled;

  const exportImage = useCallback(async () => {
    if (!exportEnabled) return;
    if (!layout || validItems.length === 0) {
      onNotify('请先添加图片', 'warning');
      return;
    }
    setBusy(true);
    try {
      // 用预览实际生效的尺寸导出，保证所见即所得
      const scale = previewSize
        ? Math.min(1, previewSize.width / Math.max(1, layout.width))
        : 1;
      const target = scale === 1 ? layout : scaleLayout(layout, scale);
      const canvas = renderSheet(target, validItems, { showLabels, palette });
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', EXPORT_QUALITY),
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
      onNotify(`已导出 ${target.width} × ${target.height}（${formatBytes(blob.size)}）`, 'success');
    } catch (error) {
      onNotify(error instanceof Error ? error.message : '导出失败', 'error');
    } finally {
      setBusy(false);
    }
  }, [layout, validItems, palette, showLabels, fileName, previewSize, onNotify, exportEnabled]);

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
        id: 'folder',
        label: '选择文件夹',
        icon: FolderOpenRegular,
        onClick: () => void onPickFolder(),
      },
      {
        id: 'export',
        label: '导出 JPG',
        icon: ArrowDownloadRegular,
        disabled: !canExport || busy,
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
  }, [registerCommands, canExport, busy, items.length, exportImage, clearAll, onPickFolder]);

  /* ── 渲染 ─────────────────────────────────────────────────── */

  const asidePanel = (
    <aside className="tb-page__aside">
      <SettingsCard title="排版">
        <Field label="分组方式">
          <Select value={mode} onChange={(_, data) => changeMode(data.value as GroupMode)}>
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
              onChange={(_, data) => changeColumns(Number(data.value))}
            />
          </Field>
        )}
        <SettingsRow label="间距" hint={`${gap}px`}>
          <Slider
            min={0}
            max={60}
            value={gap}
            onChange={(_, data) => changeGap(data.value)}
            style={{ width: 130 }}
          />
        </SettingsRow>
        <SettingsRow label="外边距" hint={`${margin}px`}>
          <Slider
            min={0}
            max={80}
            value={margin}
            onChange={(_, data) => changeMargin(data.value)}
            style={{ width: 130 }}
          />
        </SettingsRow>
        <SettingsRow label="显示文件名">
          <Switch checked={showLabels} onChange={(_, data) => changeShowLabels(data.checked)} />
        </SettingsRow>
        <SettingsRow label="背景">
          <Button
            size="small"
            icon={BACKGROUND_ICONS[background]}
            onClick={() => {
              const next = nextBackground(background);
              setBackground(next);
              saveStitchBackground(next);
            }}
          >
            {BACKGROUND_LABELS[background]}
          </Button>
        </SettingsRow>
      </SettingsCard>

      <SettingsCard title="导出">
        <Field label="文件名">
          <Input value={fileName} onChange={(_, data) => setFileName(data.value)} />
        </Field>
        <Button
          appearance="primary"
          icon={<ArrowDownloadRegular />}
          disabled={!canExport || busy}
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
          if (event.target.files) void applyBatch(Array.from(event.target.files), false);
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
          if (event.target.files) {
            void applyBatch(filterImageFiles(Array.from(event.target.files)), false);
          }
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
                      <Button
                        appearance="primary"
                        icon={<AddRegular />}
                        onClick={() => fileInputRef.current?.click()}
                      >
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
          <div className="tb-page__main tb-stitch-main">
            {items.some((item) => item.error) && (
              <Notice tone="warning">
                {items.filter((item) => item.error).length} 张图片无法解码，已跳过。请检查文件是否损坏。
              </Notice>
            )}

            <div className="tb-toolbar tb-stitch-toolbar">
              <span className="tb-muted">
                {items.length} 张
                {previewSize ? ` · ${previewSize.width} × ${previewSize.height}` : ''}
                {layout && layout.scale < 1 ? ` · 缩放 ${Math.round(layout.scale * 100)}%` : ''}
              </span>
              {rendering && <Spinner size="extra-tiny" />}
              <div className="tb-toolbar__spacer" />
              <Button
                size="small"
                icon={<DeleteRegular />}
                disabled={items.length === 0}
                onClick={clearAll}
              >
                清空
              </Button>
              <Button
                size="small"
                appearance="primary"
                icon={<ArrowDownloadRegular />}
                disabled={!canExport || busy}
                onClick={() => void exportImage()}
              >
                {busy ? '正在导出…' : '导出 JPG'}
              </Button>
            </div>

            <div
              className="tb-stitch-preview"
              data-clickable={previewUrl ? 'true' : undefined}
              role={previewUrl ? 'button' : undefined}
              tabIndex={previewUrl ? 0 : undefined}
              aria-label={previewUrl ? '打开 1:1 预览' : undefined}
              onClick={() => {
                if (previewUrl) setViewerOpen(true);
              }}
              onKeyDown={(event) => {
                if (!previewUrl) return;
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  setViewerOpen(true);
                }
              }}
            >
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt={`拼接预览：${previewSize?.width ?? 0} × ${previewSize?.height ?? 0}`}
                />
              ) : (
                <span className="tb-muted">{rendering ? '正在生成预览…' : '暂无预览'}</span>
              )}
            </div>
          </div>
          {asidePanel}
        </div>
      )}

      {/* 拖入反馈：队列为空时整屏追加；有图时上 1/4 追加、下 3/4 替换 */}
      {dragging &&
        (items.length === 0 ? (
          <div className="tb-drop-overlay" aria-hidden="true">
            <div className="tb-drop-overlay__box">
              <span className="tb-drop-overlay__icon">
                <ImageStackRegular />
              </span>
              <div className="tb-drop-overlay__title">松开即可添加到拼接队列</div>
              <div className="tb-drop-overlay__hint">
                支持图片文件与整个文件夹，导入后按图片高度自动分组换行
              </div>
            </div>
          </div>
        ) : (
          <div className="tb-drop-split" aria-hidden="true">
            <div className="tb-drop-split__zone" data-active={dropZone === 'append'}>
              <span className="tb-drop-split__icon">
                <AddRegular />
              </span>
              <div className="tb-drop-split__title">追加到队列</div>
              <div className="tb-drop-split__hint">松开后加到现有 {items.length} 张之后</div>
            </div>
            <div className="tb-drop-split__zone" data-active={dropZone === 'replace'}>
              <span className="tb-drop-split__icon">
                <ArrowSyncRegular />
              </span>
              <div className="tb-drop-split__title">替换整批</div>
              <div className="tb-drop-split__hint">松开后清空队列，换成新的一批图片</div>
            </div>
          </div>
        ))}

      <Dialog open={viewerOpen} onOpenChange={(_, data) => !data.open && setViewerOpen(false)}>
        <DialogSurface style={{ maxWidth: '96vw', width: '96vw' }}>
          <DialogBody>
            <DialogTitle>
              拼接预览 · 1:1
              {previewSize && (
                <span className="tb-muted" style={{ fontWeight: 'normal', marginLeft: 8 }}>
                  {previewSize.width} × {previewSize.height}（原始像素）
                </span>
              )}
            </DialogTitle>
            <DialogContent>
              <PixelViewer
                src={previewUrl}
                width={previewSize?.width ?? 0}
                height={previewSize?.height ?? 0}
              />
              {previewSize && (
                <p className="tb-muted" style={{ marginTop: 8 }}>
                  按 1:1 显示，鼠标在图上移动可平移查看细节。图片像素尺寸即最终导出尺寸（
                  {previewSize.width} × {previewSize.height}）。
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
 * 渲染预览用的 PNG，并保证体积不超过 limit。
 *
 * 浏览器右键「复制图片」时一律把图重编码成 PNG，剪贴板里的那就是 PNG 流。
 * 因此预览直接产出 PNG，量到的字节数等于剪贴板实际大小；超过上限就按
 * SHRINK_FACTOR 等比缩小后重编，直到达标。
 */
async function renderPreviewPng(
  layout: StitchLayout,
  items: StitchItem[],
  options: {
    showLabels: boolean;
    palette: { bg: string; cell: string; label: string; border: string };
    limit: number;
  },
): Promise<{ blob: Blob | null; scale: number }> {
  const { showLabels, palette, limit } = options;

  let lastBlob: Blob | null = null;
  const fit = await fitToByteLimit({ width: layout.width, height: layout.height }, limit, async (scale) => {
    const scaled = scale === 1 ? layout : scaleLayout(layout, scale);
    const canvas = renderSheet(scaled, items, { showLabels, palette });
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/png'),
    );
    // 立即释放画布像素，避免大图占显存
    canvas.width = 0;
    canvas.height = 0;
    lastBlob = blob;
    return blob ? blob.size : null;
  });

  return { blob: fit.bytes === null ? null : lastBlob, scale: fit.scale };
}

/** 按比例缩排版结果（宽高等比，图不变形）。 */
function scaleLayout(layout: StitchLayout, scale: number): StitchLayout {
  const round = (value: number) => Math.max(1, Math.round(value * scale));
  return {
    width: round(layout.width),
    height: round(layout.height),
    rows: layout.rows,
    scale: layout.scale * scale,
    overflow: layout.overflow,
    placements: layout.placements.map((placement) => ({
      ...placement,
      x: Math.round(placement.x * scale),
      y: Math.round(placement.y * scale),
      width: round(placement.width),
      height: round(placement.height),
    })),
  };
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

/** 批量解码为可直接绘制的图片元素；解码失败也保留一条 errored 记录用于提示。 */
async function decodeImages(files: File[]): Promise<StitchItem[]> {
  const out: StitchItem[] = [];
  for (const file of files) {
    const id = `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 8)}`;
    const url = URL.createObjectURL(file);
    const image = await loadImage(url);
    if (image) {
      out.push({
        id,
        name: file.name,
        width: image.naturalWidth,
        height: image.naturalHeight,
        file,
        url,
        image,
      });
    } else {
      URL.revokeObjectURL(url);
      out.push({
        id,
        name: file.name,
        width: 1,
        height: 1,
        file,
        url: '',
        error: '无法解码',
      });
    }
  }
  return out;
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
 * 自动化与测试环境可以用 ?autoDownload=0 关闭全部导出入口，
 * 避免下载弹窗阻塞操作。本工具自带一份，与压缩器互不依赖。
 */
function isAutoDownloadEnabled(): boolean {
  try {
    const value = new URLSearchParams(window.location.search).get('autoDownload');
    return value !== '0' && value !== 'false';
  } catch {
    return true;
  }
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
