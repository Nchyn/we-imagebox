import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Input,
  Select,
  Slider,
  Switch,
  Tooltip,
} from '@fluentui/react-components';
import {
  AddRegular,
  ArrowDownloadRegular,
  ArrowSyncRegular,
  DeleteRegular,
  DismissRegular,
  FolderOpenRegular,
  QuestionCircleRegular,
} from '@fluentui/react-icons';

import type { ToolPageProps } from '../types';
import { Badge, DropZone, NumberField } from '../../components/ui';
import { formatBytes, formatPercent } from '../../core/format';
import {
  hasTrim,
  resolveResize,
  resolveTrimEdges,
  transformedSize,
  type FlipMode,
  type RotationDegrees,
  type TrimSpec,
} from '../../core/image/geometry';
import { drawWatermarks, type WatermarkStamp } from '../../core/image/watermark';
import { applyRenameTemplate, sortNamesByName } from '../../core/image/renameTemplate';
import {
  planCompression,
  chooseSmaller,
  savingsPercent,
  type CompressAction,
} from '../../core/image/compressPlan';
import { kbToBytes } from '../../core/image/targetResolver';
import { replaceExtension, stripSizeParam, stemName } from '../../core/image/filename';
import { CompressWorkerPool, decodeToBitmap } from '../../core/image/pipeline';
import { buildZip, downloadBlob } from '../../core/image/output';
import {
  loadProcessorPreferences,
  saveProcessorPreferences,
  type ImageWatermarkPref,
  type ProcessorPreferences,
  type WatermarkPref,
} from './preferences';
import { WatermarkDialog } from './WatermarkDialog';

interface Row {
  id: string;
  file: File;
  relativePath: string;
  previewUrl: string;
  status: 'pending' | 'running' | 'done' | 'skipped' | 'error' | 'kept';
  sourceW: number;
  sourceH: number;
  outputBytes?: number;
  outputW?: number;
  outputH?: number;
  outputName?: string;
  outputUrl?: string;
  targetText?: string;
  savings?: number;
  error?: string;
  note?: string;
}

type OutputFormat = 'jpg' | 'png' | 'webp';

const STATUS_BADGES: Record<Row['status'], { text: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral' }> = {
  pending: { text: '等待', tone: 'neutral' },
  running: { text: '处理中', tone: 'info' },
  done: { text: '已处理', tone: 'success' },
  skipped: { text: '已达标', tone: 'neutral' },
  error: { text: '失败', tone: 'danger' },
  kept: { text: '保留原图', tone: 'warning' },
};

const FORMAT_OPTIONS: { value: OutputFormat; label: string }[] = [
  { value: 'jpg', label: 'JPG' },
  { value: 'png', label: 'PNG' },
  { value: 'webp', label: 'WebP' },
];

const QUICK_PRESETS = [
  { w: 1140, h: 640, label: '1140x640 横图' },
  { w: 1280, h: 720, label: '1280x720 横图' },
  { w: 640, h: 1140, label: '640x1140 竖图' },
  { w: 720, h: 1280, label: '720x1280 竖图' },
];

const RAIL_MODULES: { id: keyof ProcessorPreferences['modules']; label: string }[] = [
  { id: 'format', label: '格式' },
  { id: 'size', label: '尺寸' },
  { id: 'transform', label: '变换' },
  { id: 'watermark', label: '加Logo' },
  { id: 'trim', label: '修剪' },
  { id: 'rename', label: '重命名' },
];

const MIME_BY_FORMAT: Record<OutputFormat, 'image/jpeg' | 'image/png' | 'image/webp'> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

let rowCounter = 0;
let jobCounter = 0;

/** 主线程画布编码（品质模式）。 */
function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('画布编码失败'))),
      mime,
      mime === 'image/png' ? undefined : quality,
    );
  });
}

/** 复制 File 为独立 Blob（源文件被覆盖后仍可读）。 */
async function snapshotFile(file: File): Promise<Blob> {
  const buffer = await file.arrayBuffer();
  return new Blob([buffer], { type: file.type });
}

const IMAGE_NAME_RE = /\.(jpe?g|png|webp|gif|bmp|avif|ico)$/i;
const isImageFile = (file: File): boolean =>
  file.type.startsWith('image/') || IMAGE_NAME_RE.test(file.name);

/** 读取单个目录下的全部子项（readEntries 每次最多 100 条，需循环读到空）。 */
function readAllEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  const out: FileSystemEntry[] = [];
  return new Promise((resolve, reject) => {
    const step = (): void => {
      reader.readEntries((batch) => {
        if (batch.length === 0) return resolve(out);
        out.push(...batch);
        step();
      }, reject);
    };
    step();
  });
}

/**
 * 递归展开拖入的条目（文件 + 文件夹），返回其中的图片 File。
 * 拖入文件夹时 DataTransfer.files 不含子文件，必须用 FileSystemEntry API。
 */
async function collectFilesFromEntries(entries: FileSystemEntry[]): Promise<File[]> {
  const files: File[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File | null>((resolve) => {
        (entry as FileSystemFileEntry).file(
          (f) => resolve(f),
          () => resolve(null),
        );
      });
      if (file && isImageFile(file)) files.push(file);
      return;
    }
    if (entry.isDirectory) {
      const children = await readAllEntries((entry as FileSystemDirectoryEntry).createReader());
      for (const child of children) await walk(child);
    }
  };
  for (const entry of entries) await walk(entry);
  return files;
}

function scaleCanvas(source: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布上下文');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

function transformCanvas(
  source: HTMLCanvasElement,
  rotation: RotationDegrees,
  flip: FlipMode,
): HTMLCanvasElement {
  const size = transformedSize(source.width, source.height, rotation);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布上下文');
  ctx.translate(size.width / 2, size.height / 2);
  if (rotation) ctx.rotate((rotation * Math.PI) / 180);
  const scaleX = flip === 'horizontal' ? -1 : 1;
  const scaleY = flip === 'vertically' ? -1 : 1;
  ctx.scale(scaleX, scaleY);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

function cropCanvas(
  source: HTMLCanvasElement,
  edges: { top: number; bottom: number; left: number; right: number },
): HTMLCanvasElement {
  const width = Math.max(1, source.width - edges.left - edges.right);
  const height = Math.max(1, source.height - edges.top - edges.bottom);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布上下文');
  ctx.drawImage(source, -edges.left, -edges.top);
  return canvas;
}

export default function ImageProcessorPage({ setStatus, registerCommands, onNotify }: ToolPageProps) {
  const [prefs, setPrefs] = useState<ProcessorPreferences>(() => loadProcessorPreferences());
  const [rows, setRows] = useState<Row[]>([]);
  const [processing, setProcessing] = useState(false);
  const [wmDialog, setWmDialog] = useState<{
    open: boolean;
    editing: WatermarkPref | null;
    kind: 'text' | 'image';
  }>({ open: false, editing: null, kind: 'text' });
  const [previewRow, setPreviewRow] = useState<Row | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  /** 拖入反馈：null=未拖拽；'replace'=替换整批；'append'=追加 */
  const [dropZone, setDropZone] = useState<'append' | 'replace' | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const poolRef = useRef<CompressWorkerPool | null>(null);
  const runIdRef = useRef(0);
  const freshImportRef = useRef(false);
  const wmBitmapsRef = useRef(new Map<string, ImageBitmap>());
  const sampleImageRef = useRef<HTMLImageElement | null>(null);
  const rowsRef = useRef(rows);
  const prefsRef = useRef(prefs);
  rowsRef.current = rows;
  prefsRef.current = prefs;

  useEffect(() => {
    saveProcessorPreferences(prefs);
  }, [prefs]);

  useEffect(() => {
    return () => {
      poolRef.current?.dispose();
      poolRef.current = null;
    };
  }, []);

  const ensurePool = useCallback((): CompressWorkerPool => {
    if (!poolRef.current) poolRef.current = new CompressWorkerPool();
    return poolRef.current;
  }, []);

  const updatePrefs = useCallback((changes: Partial<ProcessorPreferences>) => {
    setPrefs((prev) => ({ ...prev, ...changes }));
  }, []);

  const patchModule = useCallback((id: keyof ProcessorPreferences['modules'], value: boolean) => {
    setPrefs((prev) => ({ ...prev, modules: { ...prev.modules, [id]: value } }));
  }, []);

  /* ── 文件导入（追加语义） ─────────────────────────────── */

  const addFiles = useCallback((files: File[]) => {
    const accepted = files.filter(
      (file) => file.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|avif|ico)$/i.test(file.name),
    );
    if (accepted.length === 0) {
      onNotify('没有可处理的图片文件', 'warning');
      return;
    }
    const newRows: Row[] = accepted.map((file) => {
      rowCounter += 1;
      return {
        id: `row-${Date.now().toString(36)}-${rowCounter}`,
        file,
        relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
        previewUrl: URL.createObjectURL(file),
        status: 'pending',
        sourceW: 0,
        sourceH: 0,
      };
    });
    freshImportRef.current = true;
    setRows((prev) => [...prev, ...newRows]);
  }, [onNotify]);

  useEffect(() => {
    const hasFiles = (event: DragEvent): boolean =>
      Boolean(event.dataTransfer?.types?.includes('Files'));

    // 拖拽反馈：仅当指针在右侧图片列表列 .ip-files 内才提示（不全屏）
    const zoneRef = { current: 'replace' as 'append' | 'replace' };

    const updateZone = (event: DragEvent): void => {
      const filesCol = document.querySelector('.ip-files');
      if (!filesCol) return;
      const rect = filesCol.getBoundingClientRect();
      const inside =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom;
      if (!inside) {
        setDropZone(null);
        return;
      }
      // 有图时：上 1/3 = 追加，下 2/3 = 替换；队列为空时只有追加
      const ratio = (event.clientY - rect.top) / rect.height;
      const zone: 'append' | 'replace' =
        rowsRef.current.length === 0 || ratio < 1 / 3 ? 'append' : 'replace';
      zoneRef.current = zone;
      setDropZone(zone);
    };

    const onEnter = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      updateZone(event);
    };
    const onLeave = (event: DragEvent): void => {
      // 依赖事件坐标判断是否真的离开列（比 dragenter/leave 计数更鲁棒，
      // 子元素间移动会产生成对的 enter/leave，计数容易失衡）。
      const filesCol = document.querySelector('.ip-files');
      if (!filesCol) return;
      const rect = filesCol.getBoundingClientRect();
      const outside =
        event.clientX <= rect.left ||
        event.clientX >= rect.right ||
        event.clientY <= rect.top ||
        event.clientY >= rect.bottom;
      if (outside || event.clientX === 0 && event.clientY === 0) {
        setDropZone(null);
      }
    };
    const onDragOver = (event: DragEvent): void => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      if (hasFiles(event)) updateZone(event);
    };

    const onDrop = (event: DragEvent): void => {
      event.preventDefault();
      const targetZone = zoneRef.current;
      setDropZone(null);
      const dt = event.dataTransfer;
      if (!dt) return;

      const entries = Array.from(dt.items)
        .map((item) => (item.kind === 'file' ? item.webkitGetAsEntry?.() : null))
        .filter((entry): entry is FileSystemEntry => Boolean(entry));

      const deliver = (files: File[]): void => {
        if (files.length === 0) return;
        // 替换整批：先清空队列
        if (targetZone === 'replace' && rowsRef.current.length > 0) {
          setRows((prev) => {
            for (const row of prev) {
              URL.revokeObjectURL(row.previewUrl);
              if (row.outputUrl) URL.revokeObjectURL(row.outputUrl);
            }
            return [];
          });
        }
        addFiles(files);
      };

      if (entries.some((entry) => entry.isDirectory)) {
        void collectFilesFromEntries(entries).then((files) => {
          if (files.length > 0) deliver(files);
          else onNotify('文件夹里没有找到图片', 'warning');
        });
      } else {
        deliver(Array.from(dt.files));
      }
    };

    const onPaste = (event: ClipboardEvent): void => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length > 0) addFiles(files);
    };

    window.addEventListener('paste', onPaste);
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [addFiles, onNotify]);

  /* ── 水印位图解码 ─────────────────────────────────────── */

  const ensureWatermarkBitmaps = useCallback(async (watermarks: WatermarkPref[]): Promise<void> => {
    await Promise.all(
      watermarks.map(async (mark) => {
        if (mark.kind !== 'image' || wmBitmapsRef.current.has(mark.id)) return;
        const imagePref = mark as ImageWatermarkPref;
        try {
          const blob = await (await fetch(imagePref.dataUrl)).blob();
          const bitmap = await createImageBitmap(blob);
          wmBitmapsRef.current.set(imagePref.id, bitmap);
        } catch {
          /* 解码失败的水印跳过 */
        }
      }),
    );
  }, []);

  const buildStamps = useCallback(
    async (
      watermarks: WatermarkPref[],
      bitmapCache: Map<string, ImageBitmap>,
    ): Promise<WatermarkStamp[]> => {
      const stamps: WatermarkStamp[] = [];
      for (const mark of watermarks) {
        if (mark.kind === 'text') {
          stamps.push({
            kind: 'text',
            content: mark.content,
            fontFamily: mark.fontFamily,
            fontSize: mark.fontSize,
            color: mark.color,
            opacity: mark.opacity,
            rotation: mark.rotation,
            mode: mark.mode,
            position: mark.position,
            x: mark.x,
            y: mark.y,
            repeatGap: mark.repeatGap,
            ratioWidthPct: mark.ratioWidthPct,
          });
        } else {
          const bitmap = bitmapCache.get(mark.id);
          if (!bitmap) continue;
          const scale = (mark as ImageWatermarkPref).scale / 100;
          stamps.push({
            kind: 'image',
            image: bitmap,
            imageWidth: Math.round(bitmap.width * scale),
            imageHeight: Math.round(bitmap.height * scale),
            opacity: mark.opacity,
            rotation: mark.rotation,
            mode: mark.mode,
            position: mark.position,
            x: mark.x,
            y: mark.y,
            repeatGap: mark.repeatGap,
            ratioWidthPct: mark.ratioWidthPct,
          });
        }
      }
      return stamps;
    },
    [],
  );

  /* ── 单文件处理 ─────────────────────────────────────── */

  const processRow = useCallback(
    async (
      row: Row,
      index: number,
      total: number,
      options: ProcessorPreferences,
      pool: CompressWorkerPool,
    ): Promise<void> => {
      setRows((prev) =>
        prev.map((r) => (r.id === row.id ? { ...r, status: 'running', error: undefined, note: undefined } : r)),
      );

      const bitmap = await decodeToBitmap(row.file);
      const sourceW = bitmap.width;
      const sourceH = bitmap.height;

      let canvas = document.createElement('canvas');
      canvas.width = sourceW;
      canvas.height = sourceH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('无法创建画布上下文');
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();

      // 尺寸
      const resize = resolveResize(sourceW, sourceH, options.resize, {
        lockAspect: options.resize.lockAspect !== false,
      });
      if (resize) canvas = scaleCanvas(canvas, resize.width, resize.height);

      // 变换
      const rotation = options.rotate as RotationDegrees;
      if (rotation) canvas = transformCanvas(canvas, rotation, 'no');
      if (options.flip !== 'no') canvas = transformCanvas(canvas, 0, options.flip as FlipMode);

      // 修剪
      const trimSpec: TrimSpec = {
        edges: {
          top: options.trim.top,
          bottom: options.trim.bottom,
          left: options.trim.left,
          right: options.trim.right,
        },
        ratio: options.trim.ratio,
      };
      if (hasTrim(trimSpec)) {
        canvas = cropCanvas(canvas, resolveTrimEdges(trimSpec, canvas.width, canvas.height));
      }

      // 水印
      const stamps = await buildStamps(options.watermarks, wmBitmapsRef.current);
      if (stamps.length > 0) {
        const stampCtx = canvas.getContext('2d');
        if (stampCtx) drawWatermarks(stampCtx, canvas.width, canvas.height, stamps);
      }

      const width = canvas.width;
      const height = canvas.height;
      const mime = MIME_BY_FORMAT[options.format];
      const extension = options.format;
      const preApplied =
        !!resize ||
        rotation !== 0 ||
        options.flip !== 'no' ||
        hasTrim(trimSpec) ||
        options.watermarks.length > 0;

      let blob: Blob;
      let status: Row['status'];
      let outputName: string;
      let targetText = '—';

      // 体积参数（-300KB 等）一律从输出名中清除
      const stem = stemName(row.file.name);
      const base0 = stripSizeParam(stem).trim();
      const renamedBase = applyRenameTemplate(
        base0,
        index,
        total,
        options.rename,
      );

      if (options.fixedSize) {
        const targetBytes = kbToBytes(options.targetKb);
        targetText = `${options.targetKb} KB`;
        const plan = planCompression({
          fileName: row.file.name,
          bytes: row.file.size,
          targetBytes,
          convertPngToJpeg: options.format === 'jpg',
          halveAboveBytes: 0,
        });

        if (plan.action === 'skip' && !preApplied) {
          blob = await snapshotFile(row.file);
          outputName = row.file.name;
          status = 'skipped';
        } else {
          const action: CompressAction = preApplied && plan.action === 'skip' ? 'compress' : plan.action;
          const jobBitmap = await createImageBitmap(canvas);
          const response = await pool.run({
            id: (jobCounter += 1),
            bitmap: jobBitmap,
            action,
            targetBytes,
            mimeType: mime,
            halveDimensions: false,
          });
          if (!response.ok) throw new Error(response.error);
          const outcome = chooseSmaller(row.file.size, {
            bytes: response.blob.size,
            mimeType: response.blob.type || mime,
            width: response.width,
            height: response.height,
            quality: response.quality,
            scale: response.scale,
          });
          if (outcome.keptOriginal) {
            blob = await snapshotFile(row.file);
            outputName = row.file.name;
            status = 'kept';
          } else {
            blob = response.blob;
            outputName = replaceExtension(renamedBase, extension);
            status = 'done';
          }
        }
      } else {
        targetText = `品质 ${options.quality}%`;
        blob = await canvasToBlob(canvas, mime, options.quality / 100);
        const outcome = chooseSmaller(row.file.size, {
          bytes: blob.size,
          mimeType: mime,
          width,
          height,
          quality: options.format === 'png' ? null : options.quality,
          scale: 1,
        });
        if (outcome.keptOriginal) {
          blob = await snapshotFile(row.file);
          outputName = row.file.name;
          status = 'kept';
        } else {
          outputName = replaceExtension(renamedBase, extension);
          status = 'done';
        }
      }

      const outputBytes = blob.size;
      const savings = savingsPercent(row.file.size, outputBytes);
      const outputUrl = URL.createObjectURL(blob);

      setRows((prev) =>
        prev.map((r) =>
          r.id === row.id
            ? {
                ...r,
                status,
                sourceW,
                sourceH,
                outputBytes,
                outputW: width,
                outputH: height,
                outputName,
                outputUrl,
                targetText,
                savings,
                error: undefined,
                note: status === 'kept' ? '结果更大，保留原图' : undefined,
              }
            : r,
        ),
      );
      if (row.outputUrl) URL.revokeObjectURL(row.outputUrl);
    },
    [buildStamps],
  );

  /* ── 批处理编排（配置即所得：文件集或配置变化都会触发） ── */

  const filesSignature = rows.map((row) => row.id).join(',');
  const runningRef = useRef(false);

  useEffect(() => {
    if (filesSignature === '') return;
    const handle = setTimeout(() => {
      void (async () => {
        if (runningRef.current) return;
        runningRef.current = true;
        setProcessing(true);
        const runId = ++runIdRef.current;
        const options = prefsRef.current;
        const currentRows = rowsRef.current;
        const pool = ensurePool();
        await ensureWatermarkBitmaps(options.watermarks);

        const outputs: { name: string; blob: Blob }[] = [];
        let done = 0;
        let okCount = 0;
        let skipCount = 0;
        let failCount = 0;
        // 编号排位：按原始文件名排序后的位置（而非导入顺序）
        const nameOrder = new Map(
          sortNamesByName(currentRows.map((r) => stemName(r.file.name))).map((name, i) => [name, i]),
        );
        for (const row of currentRows) {
          if (runIdRef.current !== runId) {
            runningRef.current = false;
            setProcessing(false);
            return;
          }
          setStatus(`处理中 ${done + 1}/${currentRows.length}`);
          try {
            const sortedIndex = nameOrder.get(stemName(row.file.name)) ?? 0;
            await processRow(row, sortedIndex, currentRows.length, options, pool);
            const latest = rowsRef.current.find((r) => r.id === row.id);
            if (latest && (latest.status === 'done' || latest.status === 'kept') && latest.outputName && latest.outputUrl) {
              const blob = await fetch(latest.outputUrl).then((response) => response.blob());
              outputs.push({ name: latest.outputName, blob });
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, status: 'error', error: message } : r)));
          }
          const finalStatus = rowsRef.current.find((r) => r.id === row.id)?.status;
          if (finalStatus === 'skipped') skipCount += 1;
          else if (finalStatus === 'error') failCount += 1;
          else okCount += 1;
          done += 1;
        }

        setStatus(
          `完成 · ${okCount} 张处理 / ${skipCount} 张达标 / ${failCount} 张失败`,
        );

        if (options.autoDownload && outputs.length > 0 && freshImportRef.current) {
          const zip = await buildZip(outputs);
          downloadBlob(zip.blob, zip.fileName);
          onNotify(`已打包 ${zip.fileName}（${outputs.length} 个文件）`, 'success');
        }
        freshImportRef.current = false;
        setProcessing(false);
        runningRef.current = false;
      })();
    }, 400);
    return () => clearTimeout(handle);
  }, [filesSignature, prefs, ensurePool, ensureWatermarkBitmaps, processRow, setStatus, onNotify]);

  /* ── 命令栏 ─────────────────────────────────────────── */

  useEffect(() => {
    registerCommands([
      {
        id: 'add-files',
        label: '添加图片',
        icon: AddRegular,
        appearance: 'primary',
        onClick: () => fileInputRef.current?.click(),
      },
      {
        id: 'add-folder',
        label: '选择文件夹',
        icon: FolderOpenRegular,
        appearance: 'secondary',
        onClick: () => folderInputRef.current?.click(),
      },
      {
        id: 'rules',
        label: '处理规则',
        icon: QuestionCircleRegular,
        overflow: true,
        onClick: () => setRulesOpen(true),
      },
      {
        id: 'clear',
        label: '清空队列',
        icon: DeleteRegular,
        overflow: true,
        disabled: rows.length === 0,
        onClick: () => setClearOpen(true),
      },
    ]);
  }, [registerCommands, rows.length]);

  useEffect(() => {
    setStatus(rows.length === 0 ? '就绪 · 拖入图片、文件夹，或按 Ctrl+V 粘贴' : `${rows.length} 张图片`);
  }, [rows.length, setStatus]);

  /* ── 操作 ─────────────────────────────────────────── */

  const removeRow = useCallback((id: string) => {
    setRows((prev) => {
      const target = prev.find((r) => r.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        if (target.outputUrl) URL.revokeObjectURL(target.outputUrl);
      }
      return prev.filter((r) => r.id !== id);
    });
  }, []);

  const clearAll = useCallback(() => {
    setClearOpen(false);
    setRows((prev) => {
      for (const row of prev) {
        URL.revokeObjectURL(row.previewUrl);
        if (row.outputUrl) URL.revokeObjectURL(row.outputUrl);
      }
      return [];
    });
    setStatus('就绪 · 拖入图片、文件夹，或按 Ctrl+V 粘贴');
    onNotify('已清空队列', 'info');
  }, [onNotify, setStatus]);

  const downloadRow = useCallback((row: Row) => {
    if (!row.outputUrl || !row.outputName) return;
    void fetch(row.outputUrl)
      .then((response) => response.blob())
      .then((blob) => downloadBlob(blob, row.outputName as string));
  }, []);

  const downloadAllZip = useCallback(async () => {
    const outputs = rowsRef.current
      .filter((row) => (row.status === 'done' || row.status === 'kept') && row.outputName && row.outputUrl)
      .map((row) => ({ name: row.outputName as string, blobUrl: row.outputUrl as string }));
    if (outputs.length === 0) {
      onNotify('没有可下载的结果', 'warning');
      return;
    }
    const payloads = await Promise.all(
      outputs.map(async (item) => ({ name: item.name, blob: await fetch(item.blobUrl).then((response) => response.blob()) })),
    );
    const zip = await buildZip(payloads);
    downloadBlob(zip.blob, zip.fileName);
    onNotify(`已打包 ${zip.fileName}`, 'success');
  }, [onNotify]);

  const openPreview = useCallback((row: Row) => {
    if (row.outputUrl) setPreviewRow(row);
  }, []);

  const openWatermarkDialog = useCallback(async (
    editing: WatermarkPref | null,
    kind: 'text' | 'image' = 'text',
  ) => {
    if (!sampleImageRef.current && rowsRef.current.length > 0) {
      const first = rowsRef.current[0];
      await new Promise<void>((resolve) => {
        const image = new Image();
        image.onload = () => {
          sampleImageRef.current = image;
          resolve();
        };
        image.onerror = () => resolve();
        image.src = first.previewUrl;
      });
    }
    setWmDialog({ open: true, editing, kind });
  }, []);

  const saveWatermark = useCallback((pref: WatermarkPref) => {
    setPrefs((prev) => {
      const exists = prev.watermarks.some((mark) => mark.id === pref.id);
      return {
        ...prev,
        watermarks: exists
          ? prev.watermarks.map((mark) => (mark.id === pref.id ? pref : mark))
          : [...prev.watermarks, pref],
      };
    });
  }, []);

  const removeWatermark = useCallback((id: string) => {
    setPrefs((prev) => ({ ...prev, watermarks: prev.watermarks.filter((mark) => mark.id !== id) }));
    wmBitmapsRef.current.delete(id);
  }, []);

  const insertRenameToken = useCallback((token: string) => {
    const input = renameInputRef.current;
    const current = prefsRef.current.rename.renameTo;
    if (input && input.selectionStart !== null) {
      const at = input.selectionStart;
      const next = current.slice(0, at) + token + current.slice(at);
      updatePrefs({ rename: { ...prefsRef.current.rename, renameTo: next } });
      requestAnimationFrame(() => {
        input.focus();
        input.setSelectionRange(at + token.length, at + token.length);
      });
    } else {
      updatePrefs({ rename: { ...prefsRef.current.rename, renameTo: current + token } });
    }
  }, [updatePrefs]);

  /* ── 渲染 ─────────────────────────────────────────── */

  const renamePreview = useMemo(() => {
    // 预览按文件名排序后展示，与编号规则一致
    const allNames = rows.length
      ? rows.map((row) => stripSizeParam(stemName(row.file.name)))
      : ['示例图片', '示例图片', '示例图片'];
    const sorted = sortNamesByName(allNames);
    const total = rows.length || 3;
    return sorted.slice(0, 6).map((name, index) => ({
      from: name,
      to: applyRenameTemplate(name, index, total, prefs.rename),
    }));
  }, [rows, prefs.rename]);

  const stats = useMemo(() => {
    const ok = rows.filter((row) => row.status === 'done' || row.status === 'kept');
    const originalBytes = ok.reduce((sum, row) => sum + row.file.size, 0);
    const outputBytes = ok.reduce((sum, row) => sum + (row.outputBytes ?? 0), 0);
    const failed = rows.filter((row) => row.status === 'error').length;
    return { count: rows.length, ok: ok.length, originalBytes, outputBytes, failed };
  }, [rows]);

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          if (event.target.files) addFiles(Array.from(event.target.files));
          event.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        hidden
        multiple
        webkitdirectory=""
        onChange={(event) => {
          if (event.target.files) addFiles(Array.from(event.target.files));
          event.target.value = '';
        }}
      />

      <WatermarkDialog
        open={wmDialog.open}
        initial={wmDialog.editing}
        initialKind={wmDialog.kind}
        sampleImage={sampleImageRef.current}
        others={prefs.watermarks}
        onClose={() => setWmDialog({ open: false, editing: null, kind: 'text' })}
        onSave={saveWatermark}
      />

      {/* 处理规则说明 */}
      <Dialog open={rulesOpen} onOpenChange={(_, data) => setRulesOpen(data.open)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>处理规则</DialogTitle>
            <DialogContent className="ip-rules">
              <p>导入后立即按当前配置自动处理；配置变更会自动重新处理所有图片。</p>
              <p>开启「固定文件大小」后，品质滑块切换为目标体积输入框（KB），按二分搜索逼近目标体积；关闭则按品质滑块编码。</p>
              <p>重命名遵循 Figma Rename Layers 模型：Match 支持正则（$1/$& 反向引用），命名文本可插入 当前名称 / 顺序编号 / 倒序编号 码，预览实时计算。</p>
              <p>输出：处理完成自动打包 ZIP（可在配置栏关闭），或从列表逐个下载。</p>
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" onClick={() => setRulesOpen(false)}>知道了</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      {/* 清空确认 */}
      <Dialog open={clearOpen} onOpenChange={(_, data) => setClearOpen(data.open)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>清空队列</DialogTitle>
            <DialogContent>将移除全部 {rows.length} 张图片与处理结果，此操作不可撤销。</DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setClearOpen(false)}>取消</Button>
              <Button appearance="primary" onClick={clearAll}>确认清空</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      {/* 对比预览 */}
      <Dialog open={previewRow !== null} onOpenChange={(_, data) => { if (!data.open) setPreviewRow(null); }}>
        <DialogSurface style={{ maxWidth: 900 }}>
          <DialogBody>
            <DialogTitle>{previewRow?.outputName ?? ''}</DialogTitle>
            <DialogContent>
              <div className="ip-compare">
                <figure>
                  <img src={previewRow?.outputUrl ?? ''} alt="处理后" />
                  <figcaption>
                    处理后 · {formatBytes(previewRow?.outputBytes ?? 0)} ·{' '}
                    {previewRow?.outputW ?? ''}×{previewRow?.outputH ?? ''}
                  </figcaption>
                </figure>
                <figure>
                  <img src={previewRow?.previewUrl ?? ''} alt="原图" />
                  <figcaption>
                    原图 · {formatBytes(previewRow?.file.size ?? 0)} ·{' '}
                    {previewRow?.sourceW ?? ''}×{previewRow?.sourceH ?? ''}
                  </figcaption>
                </figure>
              </div>
              {previewRow?.note && <p className="ip-notice">{previewRow.note}</p>}
            </DialogContent>
            <DialogActions>
              <Button
                appearance="secondary"
                icon={<ArrowDownloadRegular />}
                onClick={() => previewRow && downloadRow(previewRow)}
              >
                下载
              </Button>
              <Button appearance="primary" onClick={() => setPreviewRow(null)}>关闭</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      <div className="ip-grid">
        {/* 第 1 列：配置开关栏 */}
        <aside className="ip-rail">
          <div className="ip-col-title">配置</div>
          {RAIL_MODULES.map((module) => (
            <div className="ip-config-row" key={module.id}>
              <span className="ip-config-label">{module.label}</span>
              <Switch
                checked={prefs.modules[module.id]}
                onChange={(_, data) => patchModule(module.id, data.checked)}
                aria-label={module.label}
              />
            </div>
          ))}
          <div className="ip-config-row ip-config-row--tail">
            <span className="ip-config-label">自动下载</span>
            <Switch
              checked={prefs.autoDownload}
              onChange={(_, data) => updatePrefs({ autoDownload: data.checked })}
              aria-label="自动下载"
            />
          </div>
        </aside>

        {/* 第 2 列：设置区 */}
        <section className="ip-settings">
          {!prefs.modules.format && !prefs.modules.size && !prefs.modules.transform &&
           !prefs.modules.trim && !prefs.modules.watermark && !prefs.modules.rename && (
            <p className="ip-hint">左侧配置开关全部关闭 — 打开开关以显示对应设置。</p>
          )}

          {prefs.modules.format && (
            <section className="ip-set">
              <div className="ip-set-grid">
                <label className="ip-field">
                  <span className="ip-field__label">格式</span>
                  <Select
                    value={prefs.format}
                    onChange={(_, data) => updatePrefs({ format: data.value as OutputFormat })}
                  >
                    {FORMAT_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </Select>
                </label>
                <label className="ip-field">
                  <span className="ip-field__label">固定文件大小</span>
                  <Switch
                    checked={prefs.fixedSize}
                    onChange={(_, data) => updatePrefs({ fixedSize: data.checked })}
                  />
                </label>
                {prefs.fixedSize ? (
                  <label className="ip-field" style={{ width: 150 }}>
                    <span className="ip-field__label">目标体积（KB）</span>
                    <NumberField
                      min={10}
                      max={50000}
                      value={prefs.targetKb}
                      defaultValue={300}
                      ariaLabel="目标体积（KB）"
                      onCommit={(next) => updatePrefs({ targetKb: next })}
                    />
                  </label>
                ) : (
                  <label className="ip-field" style={{ width: 180 }}>
                    <span className="ip-field__label">品质 {prefs.quality}%</span>
                    <Slider
                      min={1}
                      max={100}
                      value={prefs.quality}
                      onChange={(_, data) => updatePrefs({ quality: data.value })}
                    />
                  </label>
                )}
              </div>
            </section>
          )}

          {prefs.modules.size && (
            <section className="ip-set">
              <div className="ip-set-grid">
                {(['width', 'height', 'percent'] as const).map((key) => (
                  <label className="ip-field ip-field--tight" style={{ width: 108 }} key={key}>
                    <span className="ip-field__label">
                      {key === 'width' ? '宽度' : key === 'height' ? '高度' : '百分比'}
                    </span>
                    <div className="ip-number">
                      <Input
                        value={prefs.resize[key] === 'auto' ? '' : prefs.resize[key]}
                        placeholder="AUTO"
                        onChange={(_, data) =>
                          updatePrefs({
                            resize: {
                              ...prefs.resize,
                              [key]: data.value.trim() === '' ? 'auto' : data.value.trim(),
                            },
                          })
                        }
                      />
                      <span className="ip-number__unit">
                        {key === 'percent' ? '%' : 'px'}
                      </span>
                    </div>
                  </label>
                ))}
              </div>
              <div className="ip-set-grid" style={{ marginTop: 14 }}>
                <div className="ip-field" style={{ width: '100%' }}>
                  <span className="ip-field__label">快速设置</span>
                  <div className="ip-chiprow">
                    {QUICK_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        className="ip-chip"
                        onClick={() =>
                          updatePrefs({
                            resize: {
                              width: String(preset.w),
                              height: String(preset.h),
                              percent: 'auto',
                              lockAspect: prefs.resize.lockAspect !== false,
                            },
                          })
                        }
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="ip-field" style={{ width: '100%' }}>
                  <label
                    style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}
                    title="开启：宽高都填时按等比缩放进该尺寸（不变形）；关闭：强制拉伸到精确宽高"
                  >
                    <Switch
                      checked={prefs.resize.lockAspect !== false}
                      onChange={(_, data) =>
                        updatePrefs({ resize: { ...prefs.resize, lockAspect: data.checked } })
                      }
                    />
                    <span className="ip-field__label" style={{ margin: 0 }}>
                      锁定比例（宽度和高度都填时等比缩放，不拉伸变形）
                    </span>
                  </label>
                </div>
              </div>
            </section>
          )}

          {prefs.modules.transform && (
            <section className="ip-set">
              <div className="ip-set-grid">
                <label className="ip-field" style={{ width: 140 }}>
                  <span className="ip-field__label">旋转</span>
                  <Select
                    value={String(prefs.rotate)}
                    onChange={(_, data) => updatePrefs({ rotate: Number(data.value) as 0 | 90 | 180 | 270 })}
                  >
                    <option value="0">0°</option>
                    <option value="90">90°</option>
                    <option value="180">180°</option>
                    <option value="270">270°</option>
                  </Select>
                </label>
                <label className="ip-field" style={{ width: 140 }}>
                  <span className="ip-field__label">翻转</span>
                  <Select
                    value={prefs.flip}
                    onChange={(_, data) => updatePrefs({ flip: data.value as FlipMode })}
                  >
                    <option value="no">不翻转</option>
                    <option value="horizontal">水平翻转</option>
                    <option value="vertically">垂直翻转</option>
                  </Select>
                </label>
              </div>
            </section>
          )}

          {prefs.modules.trim && (
            <section className="ip-set">
              {/* 等比裁切开关：独立成行，位于四向输入之上 */}
              <div className="ip-trim-ratio-row">
                <span className="ip-field__label">等比裁切</span>
                <Switch
                  checked={prefs.trim.ratio}
                  onChange={(_, data) => updatePrefs({ trim: { ...prefs.trim, ratio: data.checked } })}
                  aria-label="等比裁切"
                />
              </div>
              <div className="ip-trim-grid">
                {(['top', 'bottom', 'left', 'right'] as const).map((key) => (
                  <label className="ip-field ip-field--tight" key={key}>
                    <span className="ip-field__label">
                      {key === 'top' ? '上' : key === 'bottom' ? '下' : key === 'left' ? '左' : '右'}
                    </span>
                    <div className="ip-number">
                      <NumberField
                        min={0}
                        max={prefs.trim.ratio ? 100 : 16000}
                        value={prefs.trim[key]}
                        defaultValue={0}
                        ariaLabel={`裁剪${key === 'top' ? '上' : key === 'bottom' ? '下' : key === 'left' ? '左' : '右'}`}
                        onCommit={(next) =>
                          updatePrefs({ trim: { ...prefs.trim, [key]: next } })
                        }
                      />
                      <span className="ip-number__unit">{prefs.trim.ratio ? '%' : 'px'}</span>
                    </div>
                  </label>
                ))}
              </div>
            </section>
          )}

          {prefs.modules.watermark && (
            <section className="ip-set">
              <div className="ip-set-grid">
                <div className="ip-field">
                  <span className="ip-field__label">加Logo</span>
                  <Button
                    appearance="primary"
                    icon={<AddRegular />}
                    onClick={() => void openWatermarkDialog(null, 'image')}
                  >
                    添加图片
                  </Button>
                </div>
                <div className="ip-field">
                  <span className="ip-field__label">加警示语</span>
                  <Button
                    appearance="primary"
                    icon={<AddRegular />}
                    onClick={() => void openWatermarkDialog(null, 'text')}
                  >
                    添加文字
                  </Button>
                </div>
              </div>
              {prefs.watermarks.length > 0 && (
                <div className="ip-set-grid" style={{ marginTop: 12 }}>
                  <div className="ip-field" style={{ width: '100%' }}>
                    <span className="ip-field__label">已添加水印</span>
                    <div className="ip-chiprow">
                      {prefs.watermarks.map((mark) => (
                        <span key={mark.id} className="ip-chip ip-chip--on ip-chip--editable">
                          <button
                            type="button"
                            className="ip-chip__main"
                            title="点击编辑"
                            onClick={() => void openWatermarkDialog(mark, mark.kind)}
                          >
                            {mark.kind === 'text' ? mark.content.slice(0, 10) || '文字' : mark.name}
                          </button>
                          <button
                            type="button"
                            className="ip-chip__del"
                            aria-label="移除水印"
                            title="移除"
                            onClick={() => removeWatermark(mark.id)}
                          >
                            ✕
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </section>
          )}

          {prefs.modules.rename && (
            <section className="ip-set">
              <div className="ip-fields">
                <label className="ip-field" style={{ width: '100%' }}>
                  <span className="ip-field__label">匹配（支持正则，留空 = 整名替换）</span>
                  <Input
                    value={prefs.rename.match}
                    placeholder="例如：Icon_ 或 ([a-zA-Z]+)_(\d+)"
                    onChange={(_, data) =>
                      updatePrefs({ rename: { ...prefsRef.current.rename, match: data.value } })
                    }
                  />
                </label>
                <label className="ip-field" style={{ width: '100%' }}>
                  <span className="ip-field__label">命名为</span>
                  <Input
                    ref={renameInputRef}
                    value={prefs.rename.renameTo}
                    placeholder="命名文本，可插入下方码"
                    onChange={(_, data) =>
                      updatePrefs({ rename: { ...prefsRef.current.rename, renameTo: data.value } })
                    }
                  />
                </label>
                <div className="ip-chiprow">
                  <button type="button" className="ip-chip" onClick={() => insertRenameToken('{name}')}>
                    当前名称
                  </button>
                  <button type="button" className="ip-chip" onClick={() => insertRenameToken('{n}')}>
                    顺序编号 ↑
                  </button>
                  <button type="button" className="ip-chip" onClick={() => insertRenameToken('{N}')}>
                    倒序编号 ↓
                  </button>
                  {/* 起始序号：文本在输入框左侧同一行 */}
                  <label className="ip-inline-num">
                    <span className="ip-inline-num__label">起始序号</span>
                    <div className="ip-number" style={{ width: 84 }}>
                      <NumberField
                        min={0}
                        value={prefs.rename.startNumber}
                        defaultValue={1}
                        ariaLabel="顺序起始"
                        onCommit={(next) =>
                          updatePrefs({
                            rename: {
                              ...prefsRef.current.rename,
                              startNumber: next,
                            },
                          })
                        }
                      />
                    </div>
                  </label>
                </div>
                <div className="ip-field" style={{ width: '100%' }}>
                  <span className="ip-field__label">预览</span>
                  <div className="ip-rename-preview">
                    {renamePreview.map((item) => (
                      <p key={`ren-${item.from}-${item.to}`}>
                        <span>{item.from}</span>
                        <span className="ip-preview-arrow">→</span>
                        <b>{item.to}</b>
                      </p>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          )}
        </section>

        {/* 第 3 列：图片列表 */}
        <aside className="ip-files">
          {/* 拖入反馈：只在当前列内显示（不全屏） */}
          {dropZone !== null && (
            <div className="ip-dropzone-hint" aria-hidden="true">
              {rows.length === 0 ? (
                <div className="ip-dropzone-hint__box" data-active="true">
                  <span className="ip-dropzone-hint__icon">
                    <AddRegular />
                  </span>
                  <div className="ip-dropzone-hint__title">松开即可添加图片</div>
                  <div className="ip-dropzone-hint__desc">
                    支持图片文件与整个文件夹，导入后按当前配置自动处理
                  </div>
                </div>
              ) : (
                <div className="ip-dropzone-split">
                  <div
                    className="ip-dropzone-split__zone"
                    data-active={dropZone === 'append'}
                  >
                    <span className="ip-dropzone-hint__icon">
                      <AddRegular />
                    </span>
                    <div className="ip-dropzone-hint__title">追加到队列</div>
                    <div className="ip-dropzone-hint__desc">
                      加到现有 {rows.length} 张之后
                    </div>
                  </div>
                  <div
                    className="ip-dropzone-split__zone"
                    data-active={dropZone === 'replace'}
                  >
                    <span className="ip-dropzone-hint__icon">
                      <ArrowSyncRegular />
                    </span>
                    <div className="ip-dropzone-hint__title">替换整批</div>
                    <div className="ip-dropzone-hint__desc">清空队列，换成新的一批</div>
                  </div>
                </div>
              )}
            </div>
          )}
          {rows.length === 0 ? (
            // 拖放与文件夹递归统一由窗口级监听处理（见 onDrop），
            // DropZone 只负责点击与视觉。
            <DropZone
              icon={<AddRegular />}
              title="把图片 / 文件夹拖进来，自动开始处理"
              hint={SUPPORT_TEXT}
              onClick={() => fileInputRef.current?.click()}
              actions={
                <>
                  <Button appearance="primary" icon={<AddRegular />} onClick={() => fileInputRef.current?.click()}>
                    选择图片
                  </Button>
                  <Button icon={<FolderOpenRegular />} onClick={() => folderInputRef.current?.click()}>
                    选择文件夹
                  </Button>
                </>
              }
            />
          ) : (
            <div className="tb-surface ip-filesurface">
              <div className="tb-surface__header">
                <div className="ip-queuehead">
                  <b>{rows.length} 张图片</b>
                  {stats.ok > 0 && (
                    <span className="ip-queue-meta">
                      {formatBytes(stats.originalBytes)} → {formatBytes(stats.outputBytes)}（
                      {formatPercent(
                        stats.originalBytes > 0
                          ? ((stats.outputBytes - stats.originalBytes) / stats.originalBytes) * 100
                          : 0,
                      )}
                      ）
                    </span>
                  )}
                  {processing && <span className="ip-queue-meta">处理中…</span>}
                </div>
                <Button size="small" icon={<ArrowDownloadRegular />} onClick={() => void downloadAllZip()}>
                  下载 zip
                </Button>
              </div>
              <div className="ip-queuerows">
                {rows.map((row) => {
                  const badge = STATUS_BADGES[row.status];
                  return (
                    <div className="ip-filerow" key={row.id} onClick={() => openPreview(row)}>
                      <img className="ip-thumb" src={row.previewUrl} alt="" />
                      <div className="ip-fileinfo">
                        <p className="ip-filename">{row.outputName ?? row.file.name}</p>
                        <p className="ip-filemeta">
                          {row.sourceW > 0
                            ? `${row.sourceW}×${row.sourceH} → ${row.outputW ?? row.sourceW}×${row.outputH ?? row.sourceH} · ${formatBytes(row.file.size)}${
                                row.outputBytes ? ` → ${formatBytes(row.outputBytes)}` : ''
                              }${row.targetText ? ` · 目标 ${row.targetText}` : ''}`
                            : formatBytes(row.file.size)}
                          {row.savings !== undefined && (
                            <b className={row.savings < 0 ? 'ip-saving-good' : 'ip-saving-bad'}>
                              {' '}
                              {formatPercent(row.savings)}
                            </b>
                          )}
                        </p>
                        {row.error && <p className="ip-fileerror">{row.error}</p>}
                        {row.note && <p className="ip-filemeta">{row.note}</p>}
                      </div>
                      <Badge tone={badge.tone}>{badge.text}</Badge>
                      <div className="ip-rowactions" onClick={(event) => event.stopPropagation()}>
                        <Tooltip content="下载" relationship="label">
                          <Button
                            appearance="subtle"
                            size="small"
                            icon={<ArrowDownloadRegular />}
                            aria-label="下载"
                            disabled={!row.outputUrl}
                            onClick={() => downloadRow(row)}
                          />
                        </Tooltip>
                        <Tooltip content="移除" relationship="label">
                          <Button
                            appearance="subtle"
                            size="small"
                            icon={<DismissRegular />}
                            aria-label="移除"
                            onClick={() => removeRow(row.id)}
                          />
                        </Tooltip>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}


const SUPPORT_TEXT =
  '支持 JPG / PNG / WebP / GIF / BMP / AVIF，整页任意位置都可拖入，或按 Ctrl+V 粘贴';
