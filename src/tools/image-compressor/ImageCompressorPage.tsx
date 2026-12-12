import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  SearchBox,
  Select,
  Spinner,
  Switch,
  Tooltip,
} from '@fluentui/react-components';
import {
  AddRegular,
  ArrowDownloadRegular,
  ArrowSyncRegular,
  ChevronDownRegular,
  ClipboardPasteRegular,
  DeleteRegular,
  DismissRegular,
  DocumentArrowDownRegular,
  FolderOpenRegular,
  QuestionCircleRegular,
} from '@fluentui/react-icons';

import type { ToolPageProps } from '../types';
import { Badge, DropZone, EmptyState, Notice, NumberField, ProgressBar, SettingsCard, SettingsRow } from '../../components/ui';
import {
  clockForFile,
  formatBytes,
  formatBytesCompact,
  formatPercent,
} from '../../core/format';
import {
  DEFAULT_COMPRESS_PREFERENCES,
  loadCompressPreferences,
  saveCompressPreferences,
} from '../../core/settings';
import { matchFilenameTarget } from '../../core/image/filename';
import { resolveTarget, kbToBytes, type TargetMode, type ResolvedTarget } from '../../core/image/targetResolver';
import { RESOLUTION_TARGETS } from '../../core/image/resolutionTargets';
import { CompressWorkerPool, processImage } from '../../core/image/pipeline';
import {
  buildZip,
  detectFileSystemSupport,
  downloadBlob,
  pickDirectory,
  removeFileFromDirectory,
  writeFileToDirectory,
} from '../../core/image/output';
import { savingsPercent } from '../../core/image/compressPlan';
import { useBridge } from '../../app/BridgeProvider';
import {
  sendArchiveToClipboard,
  sendFileToClipboard,
  uploadArchiveToCache,
} from '../../core/bridge/client';

type RowStatus = 'pending' | 'running' | 'done' | 'skipped' | 'error' | 'kept';

interface Row {
  id: string;
  file: File;
  width: number;
  height: number;
  target: ResolvedTarget;
  status: RowStatus;
  outputBytes?: number;
  outputName?: string;
  /** 压缩结果的预览 URL（仅成功时存在） */
  outputUrl?: string;
  previewUrl?: string;
  error?: string;
  note?: string;
  quality?: number | null;
  scale?: number;
  /**
   * 这一行是否按「超大图减半」处理过：分辨率已减半、目标是 20MB 而不是输入框的值。
   * 结果面板据此显示真实生效的目标，而不是那个被忽略的输入值。
   */
  halvedForPaste?: boolean;
  relativePath: string;
}

const PRESETS = [
  { kb: 150, label: '150 KB' },
  { kb: 300, label: '300 KB' },
  { kb: 500, label: '500 KB' },
  { kb: 1000, label: '1 MB' },
];

const SORTED_RESOLUTIONS = [...RESOLUTION_TARGETS].sort(
  (a, b) => a.width - b.width || a.height - b.height,
);

const STATUS_LABELS: Record<RowStatus, { text: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral' }> = {
  pending: { text: '等待', tone: 'neutral' },
  running: { text: '处理中', tone: 'info' },
  done: { text: '已压缩', tone: 'success' },
  skipped: { text: '已达标', tone: 'neutral' },
  error: { text: '失败', tone: 'danger' },
  kept: { text: '保留原图', tone: 'warning' },
};

/**
 * 单张图能贴进企业微信的体积上限。
 * 与本地剪贴板服务的单文件上限一致（bridge/client.ts 的 FILE_MAX_BYTES）。
 * 「尺寸减半」开关打开时，超过这个体积的图会被减半并压到它以内，
 * 不再受输入框目标约束 —— 这类超大图按 300KB 压既慢又不必要。
 */
const PASTE_LIMIT_BYTES = 20_000_000;

/**
 * 是否在压缩完成后自动下载 / 写回。
 * 自动化与测试环境可以用 ?autoDownload=0 关闭，避免下载弹窗阻塞操作。
 */
function isAutoDownloadEnabled(): boolean {
  try {
    const value = new URLSearchParams(window.location.search).get('autoDownload');
    return value !== '0' && value !== 'false';
  } catch {
    return true;
  }
}

export default function ImageCompressorPage({ setStatus, registerCommands, onNotify }: ToolPageProps) {
  /** 参数偏好从本地恢复，刷新后保持上次的设置 */
  const prefs = useMemo(() => loadCompressPreferences(), []);
  const support = useMemo(detectFileSystemSupport, []);
  const bridge = useBridge();

  const [rows, setRows] = useState<Row[]>([]);
  const [mode, setMode] = useState<TargetMode>(prefs.mode);
  const [manualKb, setManualKb] = useState(prefs.manualKb);
  const [fallbackKb, setFallbackKb] = useState(prefs.fallbackKb);
  /**
   * 目标体积输入框被删空时为 true。空着期间目标体积沿用最近一次有效值，
   * 界面数值保持空白（NumberField 自己维护草稿），不做任何回填。
   */
  const [targetKbEmpty, setTargetKbEmpty] = useState(false);
  /** 用于在目标体积为空时把焦点移回输入框 */
  const targetKbWrapRef = useRef<HTMLDivElement | null>(null);
  const [useResolutionTable, setUseResolutionTable] = useState(prefs.useResolutionTable);
  /**
   * 记录「分辨率自动匹配」是否是被切到手动模式时自动关闭的。
   * 只有这种情况，切回文件名优先才自动恢复；用户手动关掉的不动。
   * 初值从本地读，否则刷新后这个来源标记会丢失，切回时漏掉恢复。
   */
  const resolutionAutoDisabledRef = useRef(prefs.resTableAutoDisabled);
  // 默认开启：PNG 转 JPG 通常能显著减小体积
  const [convertPngToJpeg, setConvertPngToJpeg] = useState(prefs.convertPngToJpeg);
  const [halveLarge, setHalveLarge] = useState(prefs.halveLarge);
  /** 不自动下载：压缩完成后直接放剪贴板，不触发 ZIP 下载 */
  const [noAutoDownload, setNoAutoDownload] = useState(prefs.noAutoDownload);
  const [stripParams, setStripParams] = useState(prefs.stripParams);
  const [filter, setFilter] = useState<'all' | RowStatus>('all');
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<'name' | 'size' | 'result' | 'savings'>('name');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [previewRow, setPreviewRow] = useState<Row | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [bridgeBusy, setBridgeBusy] = useState(false);
  /**
   * 待确认的文件夹覆盖任务。
   * 拖入文件夹时先不处理，弹确认框；确认后直接写回原目录。
   */
  const [pendingFolder, setPendingFolder] = useState<{
    dir: FileSystemDirectoryHandle;
    /** 拖入的文件夹名，用作 zip 包名 */
    name: string;
    files: { file: File; relativePath: string }[];
  } | null>(null);

  /** 当前批次来自哪个文件夹（用于 zip 命名）；非文件夹批次为空 */
  const batchFolderNameRef = useRef<string>('');

  const poolRef = useRef<CompressWorkerPool | null>(null);
  const cancelRef = useRef(false);
  /** 等待自动压缩的行（导入后立即消费） */
  const autoQueueRef = useRef<Row[]>([]);
  const [autoTick, setAutoTick] = useState(0);
  const [presetOpen, setPresetOpen] = useState(prefs.presetOpen);

  const togglePresetTable = useCallback(() => {
    setPresetOpen((open) => {
      const next = !open;
      saveCompressPreferences({ presetOpen: next });
      return next;
    });
  }, []);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const rowsRef = useRef<Row[]>([]);
  rowsRef.current = rows;

  useEffect(() => () => poolRef.current?.dispose(), []);

  /**
   * 统一切换目标体积模式：
   * - 切到手动控制时关闭「分辨率自动匹配」，并记下是自动关的
   * - 切回文件名优先时，仅当上次是自动关的才恢复
   */
  const switchMode = useCallback((next: TargetMode) => {
    setMode((prev) => {
      if (prev === next) return prev;

      if (next === 'manual') {
        setUseResolutionTable((enabled) => {
          if (enabled) {
            resolutionAutoDisabledRef.current = true;
            saveCompressPreferences({
              mode: next,
              useResolutionTable: false,
              resTableAutoDisabled: true,
            });
            return false;
          }
          saveCompressPreferences({ mode: next });
          return enabled;
        });
      } else {
        if (resolutionAutoDisabledRef.current) {
          resolutionAutoDisabledRef.current = false;
          setUseResolutionTable(true);
          saveCompressPreferences({
            mode: next,
            useResolutionTable: true,
            resTableAutoDisabled: false,
          });
        } else {
          saveCompressPreferences({ mode: next });
        }
      }

      return next;
    });
  }, []);

  const targetOptions = useMemo(
    () => ({ mode, manualKb, fallbackKb, useResolutionTable }),
    [mode, manualKb, fallbackKb, useResolutionTable],
  );
  /** 追加粘贴时要在 addFiles 里同步算目标，用 ref 避免把它拉进依赖 */
  const targetOptionsRef = useRef(targetOptions);
  targetOptionsRef.current = targetOptions;

  /* ── 添加文件 ─────────────────────────────────────────────── */

  /**
   * 添加文件。
   *
   * 默认「新建一批」：丢弃上一批的行、结果与缩略图 URL。
   * 传入 `{ append: true }` 时改为并入当前批次 —— 粘贴走这条路，
   * 因为用户连续粘贴多张图时，把前一张顶掉是反直觉的。
   */
  const addFiles = useCallback(
    async (
      incoming: { file: File; relativePath: string }[],
      options: {
        /** 本批来自哪个文件夹；决定 zip 包名。空则用默认名 */
        folderName?: string;
        /** true = 并入当前批次，不丢弃已有结果 */
        append?: boolean;
      } = {},
    ) => {
      const { folderName = '', append = false } = options;
      const images = incoming.filter((item) => item.file.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(item.file.name));
      if (images.length === 0) {
        onNotify('没有找到可处理的图片（支持 JPG / PNG / WebP）', 'warning');
        return;
      }

      if (append && rowsRef.current.length > 0) {
        /*
         * 追加模式：保留已有行与结果，只把新图接在后面重新排队。
         * 不能递增 batchId —— 它是「旧结果作废」的信号，递增会把
         * 上一批已完成的输出全部丢进 resultRefs 的回收黑洞。
         */
        const startIndex = rowsRef.current.length;
        const appended: Row[] = [];
        for (const [offset, item] of images.entries()) {
          let width = 0;
          let height = 0;
          let previewUrl: string | undefined;
          try {
            const bitmap = await createImageBitmap(item.file, { imageOrientation: 'from-image' });
            width = bitmap.width;
            height = bitmap.height;
            bitmap.close();
            previewUrl = URL.createObjectURL(item.file);
          } catch {
            previewUrl = undefined;
          }
          appended.push({
            id: `${item.relativePath}-${item.file.size}-${startIndex + offset}-${Math.random().toString(36).slice(2, 8)}`,
            file: item.file,
            width,
            height,
            target: resolveTarget(
              { fileName: item.file.name, width, height },
              targetOptionsRef.current,
            ),
            status: 'pending',
            relativePath: item.relativePath,
            previewUrl,
          });
        }

        setRows((prev) => {
          const merged = [...prev, ...appended];
          rowsRef.current = merged;
          return merged;
        });
        autoQueueRef.current = appended;
        setAutoTick((tick) => tick + 1);
        return;
      }

      // 丢弃上一批：批次号 +1 让旧结果失效，取消进行中的任务，回收 URL
      batchIdRef.current += 1;
      cancelRef.current = true;
      // 文件夹拖入时由调用方传入名字，散图批次为空
      batchFolderNameRef.current = folderName;
      autoQueueRef.current = [];
      rowsRef.current.forEach((row) => {
        if (row.previewUrl) URL.revokeObjectURL(row.previewUrl);
        if (row.outputUrl) URL.revokeObjectURL(row.outputUrl);
      });
      resultRefs.current.clear();
      latestStatusRef.current.clear();
      outputNameRef.current.clear();
      setRows([]);

      const next: Row[] = [];
      for (const item of images) {
        let width = 0;
        let height = 0;
        let previewUrl: string | undefined;
        try {
          const bitmap = await createImageBitmap(item.file, { imageOrientation: 'from-image' });
          width = bitmap.width;
          height = bitmap.height;
          bitmap.close();
          previewUrl = URL.createObjectURL(item.file);
        } catch {
          previewUrl = undefined;
        }

        next.push({
          id: `${item.relativePath}-${item.file.size}-${Math.random().toString(36).slice(2, 8)}`,
          file: item.file,
          width,
          height,
          target: resolveTarget(
            { fileName: item.file.name, width, height },
            { mode, manualKb, fallbackKb, useResolutionTable },
          ),
          status: 'pending',
          previewUrl,
          relativePath: item.relativePath,
        });
      }

      setRows(next);
      // 导入即开始压缩，无需再点「开始」
      autoQueueRef.current = next;
      setAutoTick((tick) => tick + 1);
      // 这里不再弹 toast：状态栏已经显示进度，紧接着压缩完成还会弹结果提示。
      // 两条 toast 连发时，后一条会把前一条顶上去，看起来像"一闪就没了"。
    },
    [mode, manualKb, fallbackKb, useResolutionTable, onNotify],
  );

  const handleFileList = useCallback(
    (
      list: FileList | File[],
      options?: { prefix?: string; autoZip?: boolean; append?: boolean },
    ) => {
      const prefix = options?.prefix ?? '';
      const files = Array.from(list).map((file) => ({
        file,
        relativePath: prefix + file.name,
      }));
      // 输出意图必须在 addFiles 之前定好：addFiles 内部会立刻触发自动压缩，
      // 放到 .then() 里赋值已经太晚，runCompression 读到的会是上一批的意图
      if (options?.autoZip) autoOutputRef.current = { kind: 'zip' };
      void addFiles(files, { append: options?.append });
    },
    [addFiles],
  );

  const onPickFolder = useCallback(async () => {
    if (support.directoryPicker) {
      const dir = await pickDirectory();
      if (!dir) return;
      const collected: { file: File; relativePath: string }[] = [];
      await walkDirectory(dir, '', collected);
      if (collected.length === 0) {
        onNotify('该文件夹内没有可处理的图片', 'warning');
        return;
      }
      // 自动化场景跳过确认框，直接按 ZIP 处理
      if (!isAutoDownloadEnabled()) {
        autoOutputRef.current = { kind: 'zip' };
        void addFiles(collected, { folderName: dir.name });
        return;
      }

      // 与拖入文件夹一致：先确认是否覆盖
      setPendingFolder({ dir, name: dir.name, files: collected });
      return;
    }
    folderInputRef.current?.click();
  }, [support.directoryPicker, onNotify]);

  // 粘贴
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length > 0) {
        event.preventDefault();
        // 粘贴用追加语义：连续贴多张图时不该把前一张顶掉
        handleFileList(files, { prefix: 'paste/', append: true });
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleFileList]);

  // 全局拖放
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    let depth = 0;
    const onEnter = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      depth += 1;
      setDragging(true);
    };
    const onLeave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    };
    /**
     * 拖入处理，按来源分流：
     * - 文件夹（且浏览器支持目录句柄）→ 弹确认框，确认后直接覆盖原目录
     * - 图片文件，或浏览器不支持目录操作 → 自动打包 ZIP 下载
     *
     * 浏览器默认只把文件夹放进 items，dataTransfer.files 里没有内容，
     * 所以必须走 webkitGetAsEntry / getAsFileSystemHandle 才能拿到目录。
     */
    const onDrop = (event: DragEvent) => {
      depth = 0;
      setDragging(false);
      const dt = event.dataTransfer;
      if (!dt) return;

      const items = Array.from(dt.items);
      const entries = items
        .map((item) => (item.webkitGetAsEntry ? item.webkitGetAsEntry() : null))
        .filter((entry): entry is FileSystemEntry => entry !== null);

      const dirEntry = entries.find((entry) => entry.isDirectory);

      // ── 情况 A：拖入的是文件夹 ──────────────────────────────
      if (dirEntry) {
        event.preventDefault();

        // 拿目录句柄用于覆盖写回；拿不到就降级为 ZIP
        const first = items[0] as (DataTransferItem & {
          getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
        }) | undefined;
        const handlePromise: Promise<FileSystemHandle | null> = support.directoryPicker && first?.getAsFileSystemHandle
          ? first.getAsFileSystemHandle()
          : Promise.resolve(null);

        void Promise.all([collectDroppedEntries([dirEntry]), handlePromise])
          .then(([collected, handle]) => {
            if (collected.length === 0) {
              onNotify(`「${dirEntry.name}」里没有可处理的图片`, 'warning');
              return;
            }

            // 自动化场景不弹确认框，直接走 ZIP
            if (!isAutoDownloadEnabled()) {
              autoOutputRef.current = { kind: 'zip' };
              void addFiles(collected, { folderName: dirEntry.name });
              return;
            }

            if (handle && handle.kind === 'directory') {
              // 交给确认对话框，确认后覆盖
              setPendingFolder({
                dir: handle as FileSystemDirectoryHandle,
                name: (handle as FileSystemDirectoryHandle).name,
                files: collected,
              });
              return;
            }

            // 浏览器不支持目录写入 → 走 ZIP
            onNotify('当前浏览器不支持直接覆盖文件夹，改为打包 ZIP 下载', 'warning');
            autoOutputRef.current = { kind: 'zip' };
            void addFiles(collected, { folderName: dirEntry.name });
          })
          .catch(() => onNotify('读取拖入的文件夹失败', 'error'));
        return;
      }

      // ── 情况 B：拖入的是文件 ────────────────────────────────
      if (!dt.files.length) return;
      event.preventDefault();

      if (support.directoryPicker) {
        // 支持目录操作：也走自动 ZIP（用户拖的是散落文件，没有可覆盖的目录）
        handleFileList(dt.files, { autoZip: true });
      } else {
        handleFileList(dt.files, { autoZip: true });
      }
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
  }, [handleFileList]);

  /* ── 目标重新解析 ─────────────────────────────────────────── */

  useEffect(() => {
    setRows((prev) =>
      prev.map((row) => ({
        ...row,
        target: resolveTarget(
          { fileName: row.file.name, width: row.width, height: row.height },
          targetOptions,
        ),
      })),
    );
  }, [targetOptions]);

  /* ── 执行压缩 ─────────────────────────────────────────────── */

  const runCompression = useCallback(
    async (
      targets?: Row[],
      output?:
        | { kind: 'zip' }
        | { kind: 'overwrite'; dir: FileSystemDirectoryHandle; alsoClipboard?: boolean }
        | { kind: 'clipboard' },
    ) => {
      const queue = (targets ?? rowsRef.current).filter((row) => row.status === 'pending' || row.status === 'error');
      if (queue.length === 0) {
        onNotify('没有待处理的图片', 'info');
        return;
      }

      // 目标体积还空着就先别压：聚焦回去并提示，避免按隐形兜底值压出错的结果
      if (targetKbEmpty) {
        const input = targetKbWrapRef.current?.querySelector('input');
        input?.focus();
        setStatus('请先填写目标大小');
        onNotify('请先填写目标大小', 'warning');
        return;
      }

      // 新批次接管：旧批次的 worker 会因 cancelRef 与批次号双重保护而失效
      cancelRef.current = false;
      const batchId = batchIdRef.current;
      setRunning(true);
      setProgress({ done: 0, total: queue.length });

      if (!poolRef.current) poolRef.current = new CompressWorkerPool();
      const pool = poolRef.current;

      let completed = 0;
      const ids = new Set(queue.map((row) => row.id));

      setRows((prev) =>
        prev.map((row) => (ids.has(row.id) ? { ...row, status: 'running', error: undefined } : row)),
      );

      const worker = async (row: Row) => {
        if (cancelRef.current) return;
        try {
          const result = await processImage(pool, row.file, {
            targetBytes: kbToBytes(row.target.kb),
            convertPngToJpeg,
            // 开关打开时：超过 20MB 就减半，并强制压到 20MB 以内（忽略输入框目标）
            halveAboveBytes: halveLarge ? PASTE_LIMIT_BYTES : 0,
            pasteLimitBytes: PASTE_LIMIT_BYTES,
            stripParams,
          });

          // 批次已被替换：丢弃这条迟到结果，不要污染新列表
          if (batchId !== batchIdRef.current) return;

          resultRefs.current.set(row.id, result.blob);
          outputNameRef.current.set(row.id, result.outputName);
          latestStatusRef.current.set(
            row.id,
            result.skipped ? 'skipped' : result.action === 'keep-original' ? 'kept' : 'done',
          );
          const outputUrl = URL.createObjectURL(result.blob);

          setRows((prev) =>
            prev.map((item) =>
              item.id === row.id
                ? {
                    ...item,
                    status: result.skipped ? 'skipped' : result.action === 'keep-original' ? 'kept' : 'done',
                    outputBytes: result.blobBytes,
                    outputName: result.outputName,
                    outputUrl,
                    quality: result.outcome?.quality ?? null,
                    scale: result.outcome?.scale ?? 1,
                    // 记下这一行走了超大图路径，结果面板要显示 20MB 而不是输入框目标
                    halvedForPaste: halveLarge && row.file.size > PASTE_LIMIT_BYTES,
                    note:
                      result.reason === 'already-below-target'
                        ? '原本已小于目标'
                        : result.reason === 'would-grow'
                          ? '压缩后更大，保留原图'
                          : undefined,
                  }
                : item,
            ),
          );
        } catch (error) {
          setRows((prev) =>
            prev.map((item) =>
              item.id === row.id
                ? { ...item, status: 'error', error: error instanceof Error ? error.message : String(error) }
                : item,
            ),
          );
        } finally {
          completed += 1;
          setProgress({ done: completed, total: queue.length });
        }
      };

      const concurrency = pool.size;
      const iterator = queue.values();
      const runners = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
        for (let next = iterator.next(); !next.done; next = iterator.next()) {
          if (cancelRef.current) break;
          await worker(next.value);
        }
      });

      await Promise.all(runners);
      // 只有当前批次才有权结束「运行中」状态
      if (batchId === batchIdRef.current) setRunning(false);

      if (cancelRef.current) {
        onNotify('已取消，完成的结果仍可导出', 'warning');
        return;
      }

      // 完成后的输出：文件夹覆盖，或自动下载 ZIP
      const finished = queue.filter(
        (row) =>
          resultRefs.current.has(row.id) &&
          ['done', 'skipped', 'kept'].includes(
            // 用 ref 里的最新状态判断，queue 是闭包快照
            latestStatusRef.current.get(row.id) ?? row.status,
          ),
      );

      // 自动化场景（?autoDownload=0）跳过自动输出，仅留在队列里等手动导出
      if (!isAutoDownloadEnabled()) {
        if (finished.length > 0) {
          onNotify(`处理完成 ${finished.length} 张（自动输出已关闭）`, 'success');
        }
        return;
      }

      if (output?.kind === 'overwrite') {
        if (finished.length === 0) {
          onNotify('没有可写回的结果', 'warning');
          return;
        }
        await writeBackRef.current(output.dir, finished);
        // 覆盖的同时把整批结果放进系统剪贴板并留档到服务缓存
        await archiveToBridgeRef.current(finished, output.alsoClipboard !== false);
      } else if (output?.kind === 'clipboard') {
        if (finished.length === 0) {
          onNotify('没有可复制的结果', 'warning');
          return;
        }
        await sendBatchToClipboardRef.current(finished);
      } else if (noAutoDownload && bridgeRef.current.state === 'online') {
        /*
         * 不自动下载：直接把结果放进文件剪贴板，不触发浏览器下载。
         * 单张直贴、多张打 zip —— 用户往往是为了立刻粘贴，多一次解压没必要。
         * 写入失败时退回 ZIP 下载，保证结果不丢。
         */
        if (finished.length === 0) return;
        try {
          await sendRowsToClipboardRef.current(finished);
        } catch (error) {
          onNotify(
            `${error instanceof Error ? error.message : '放入剪贴板失败'}，已改为下载 ZIP`,
            'warning',
          );
          await exportZipRef.current(finished, { silent: false });
        }
      } else {
        await exportZipRef.current(finished, { silent: finished.length === 0 });
      }
    },
    [convertPngToJpeg, halveLarge, stripParams, onNotify, targetKbEmpty, setStatus, noAutoDownload],
  );

  const resultRefs = useRef(new Map<string, Blob>());
  /** 每行的最新状态，避免在 runCompression 收尾时读到闭包里的旧值 */
  const latestStatusRef = useRef(new Map<string, RowStatus>());
  /**
   * 每行的最终输出文件名。
   * queue 是启动时的快照，里面还没有 outputName；
   * 覆盖/导出的路径必须读这里的最新值，否则会退回原始文件名（PNG 转 JPG 后仍是 .png）。
   */
  const outputNameRef = useRef(new Map<string, string>());
  /**
   * 批次号。每次「新建一批」自增，旧批次仍在跑的 worker 结果会被丢弃，
   * 避免把上一批的状态写进新列表。
   */
  const batchIdRef = useRef(0);
  /** 本轮任务的输出意图：拖入即决定，压缩完成后据此自动输出 */
  const autoOutputRef = useRef<
    | { kind: 'zip' }
    | { kind: 'overwrite'; dir: FileSystemDirectoryHandle; alsoClipboard?: boolean }
    | { kind: 'clipboard' }
    | null
  >(null);
  /** 输出函数由后面的 useCallback 定义，这里用 ref 转发，避开声明顺序 */
  const exportZipRef = useRef<(rows: Row[], options?: { silent?: boolean }) => Promise<void>>(async () => {});
  const writeBackRef = useRef<
    (dir: FileSystemDirectoryHandle, rows: Row[]) => Promise<{ written: number; failed: number }>
  >(async () => ({ written: 0, failed: 0 }));
  const sendBatchToClipboardRef = useRef<(rows: Row[]) => Promise<void>>(async () => {});
  /** 单张直贴（不打包），供「不自动下载」用 */
  const sendRowsToClipboardRef = useRef<(rows: Row[]) => Promise<void>>(async () => {});
  /** 读最新 bridge 状态，避免把整个对象塞进 runCompression 的依赖 */
  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;
  /** 只把 zip 传到服务缓存，不碰剪贴板（覆盖模式下顺带留档） */
  const archiveToBridgeRef = useRef<(rows: Row[], alsoClipboard: boolean) => Promise<void>>(async () => {});

  /**
   * 自动压缩：导入的文件进入队列后立即开始处理，与参考站一致。
   * 只在没有正在进行的任务时启动，避免逐张导入时反复打断。
   */
  useEffect(() => {
    if (autoTick === 0) return;
    // 旧批次仍在运行时先等待；它结束后本 effect 会因 running 变化再次执行
    if (running) return;

    const pendingRows = autoQueueRef.current;
    if (pendingRows.length === 0) return;
    autoQueueRef.current = [];
    const output = autoOutputRef.current ?? { kind: 'zip' };
    autoOutputRef.current = null;
    void runCompression(pendingRows, output);
    // runCompression 每次渲染都是新引用，故不放进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoTick, running]);

  const handleCancel = useCallback(() => {
    cancelRef.current = true;
    onNotify('正在停止…', 'info');
  }, [onNotify]);

  /* ── 导出 ─────────────────────────────────────────────────── */

  const successRows = useMemo(
    () => rows.filter((row) => (row.status === 'done' || row.status === 'skipped' || row.status === 'kept') && resultRefs.current.has(row.id)),
    [rows],
  );

  /**
   * 打包并下载 ZIP。
   * 显式传入 rows 时按传入的集合打包（用于「拖入文件 → 自动下载」），
   * 不传则打包当前所有成功结果。
   */
  const handleExportZip = useCallback(
    async (targets?: Row[], options: { silent?: boolean } = {}) => {
      const list = targets ?? successRows;
      if (list.length === 0) {
        if (!options.silent) onNotify('还没有可导出的结果', 'warning');
        return;
      }
      const files = list.map((row) => {
        const finalName = outputNameRef.current.get(row.id) ?? row.outputName ?? row.file.name;
        return {
          name:
            row.relativePath && row.relativePath.includes('/')
              ? joinPath(row.relativePath, finalName)
              : finalName,
          blob: resultRefs.current.get(row.id) as Blob,
        };
      }).filter((item) => item.blob instanceof Blob);

      if (files.length === 0) {
        if (!options.silent) onNotify('结果尚未生成完成', 'warning');
        return;
      }

      const zip = await buildZip(files);
      downloadBlob(zip.blob, zip.fileName);
      onNotify(`已下载 ZIP：${zip.entries} 个文件（${formatBytes(zip.blob.size)}）`, 'success');
    },
    [successRows, onNotify],
  );

  /**
   * 把指定结果写回给定的目录句柄（文件夹拖入确认后调用）。
   * 覆盖语义：同名文件直接替换。
   */
  const writeBackTo = useCallback(
    async (root: FileSystemDirectoryHandle, targets: Row[]): Promise<{ written: number; failed: number }> => {
      let written = 0;
      const failures: string[] = [];
      for (const row of targets) {
        try {
          const blob = resultRefs.current.get(row.id);
          if (!blob) continue;

          /**
           * 覆盖前先放掉这一行的所有对象 URL。
           * Windows 上 createObjectURL 会对源文件持有句柄，
           * 不释放就 createWritable() 会报
           * 「The requested file could not be read」。
           */
          if (row.previewUrl) URL.revokeObjectURL(row.previewUrl);
          if (row.outputUrl) URL.revokeObjectURL(row.outputUrl);

          const finalName = outputNameRef.current.get(row.id) ?? row.outputName ?? row.file.name;
          const relative = row.relativePath.includes('/')
            ? joinPath(row.relativePath, finalName)
            : finalName;
          await writeFileToDirectory(root, relative, blob);

          // PNG→JPG 后原 .png 仍在，删除它以完成真正的「替换」
          if (finalName !== row.file.name) {
            await removeFileFromDirectory(root, row.relativePath);
          }

          written += 1;
        } catch (error) {
          failures.push(`${row.file.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (failures.length > 0) {
        onNotify(`已覆盖 ${written} 个，失败 ${failures.length} 个`, 'warning');
      }
      // 全部成功时不在这里提示：由 handleArchiveToBridge 统一报「已覆盖 + 已缓存」，
      // 避免连续弹两条成功提示。
      return { written, failed: failures.length };
    },
    [onNotify],
  );

  /**
   * 覆盖原文件夹后，把整批结果打成 zip。
   * alsoClipboard 为 true 时同时放进系统剪贴板，否则只留档到服务缓存。
   * 服务不可用或失败时静默忽略 —— 写回本身已经成功，不该因此报错。
   */
  const handleArchiveToBridge = useCallback(
    async (rows: Row[], alsoClipboard: boolean) => {
      if (bridge.state !== 'online' || !bridge.connection) return;
      try {
        const files = rows
          .map((row) => {
            const blob = resultRefs.current.get(row.id);
            if (!blob) return null;
            return {
              name: joinPath(row.relativePath, row.outputName ?? row.file.name),
              blob,
            };
          })
          .filter((item): item is { name: string; blob: Blob } => item !== null);
        if (files.length === 0) return;

        const zip = await buildZip(files);
        const zipName = `${batchFolderNameRef.current || '覆盖留档'}_${clockForFile(new Date())}.zip`;

        if (alsoClipboard) {
          // 直接放进剪贴板（服务端也会把 zip 存在自己的缓存目录里）
          await sendArchiveToClipboard(bridge.connection, zip.blob, zipName);
          onNotify(`已覆盖原文件，压缩包已放入剪贴板（${files.length} 个）`, 'success');
        } else {
          await uploadArchiveToCache(bridge.connection, zip.blob, zipName);
          onNotify(`已覆盖原文件，压缩包已存入本地缓存（${files.length} 个）`, 'success');
        }
      } catch {
        /* 留档失败不影响覆盖结果，静默忽略 */
      }
    },
    [bridge.state, bridge.connection, onNotify],
  );

  // 把实现挂到 ref，供 runCompression 收尾时调用
  exportZipRef.current = (rows, options) => handleExportZip(rows, options);
  writeBackRef.current = (dir, rows) => writeBackTo(dir, rows);
  sendBatchToClipboardRef.current = (rows) => handleSendBatchToClipboard(rows);
  archiveToBridgeRef.current = (rows, alsoClipboard) => handleArchiveToBridge(rows, alsoClipboard);

  const handleSendToClipboard = useCallback(async () => {
    if (bridge.state !== 'online' || !bridge.connection) {
      onNotify('未检测到本地剪贴板服务，请在设置中查看', 'warning');
      return;
    }
    if (successRows.length === 0) {
      onNotify('还没有可复制的结果', 'warning');
      return;
    }
    setBridgeBusy(true);
    try {
      const files = successRows.map((row) => ({
        name: row.outputName ?? row.file.name,
        blob: resultRefs.current.get(row.id) as Blob,
      }));
      const zip = await buildZip(files);
      await sendArchiveToClipboard(bridge.connection, zip.blob, zip.fileName);
      onNotify('ZIP 已放入文件剪贴板，可直接粘贴', 'success');
    } catch (error) {
      onNotify(error instanceof Error ? error.message : '复制失败', 'error');
    } finally {
      setBridgeBusy(false);
    }
  }, [bridge.state, bridge.connection, successRows, onNotify]);

  /**
   * 单张放入剪贴板。
   * 有压缩结果用结果，没有则退回原图（你选择「任何行可用」）。
   */
  const handleSendRowToClipboard = useCallback(
    async (row: Row) => {
      if (bridge.state !== 'online' || !bridge.connection) return;
      setBridgeBusy(true);
      try {
        const result = resultRefs.current.get(row.id);
        if (result) {
          const name = row.outputName ?? row.file.name;
          await sendFileToClipboard(bridge.connection, result, name);
        } else {
          // 未处理的图直接上传原文件；服务端只收 JPEG，非 JPEG 需先转码
          const jpeg = await toJpegBlob(row.file);
          await sendFileToClipboard(bridge.connection, jpeg, jpegName(row.file.name));
        }
        onNotify(`「${row.file.name}」已放入文件剪贴板`, 'success');
      } catch (error) {
        onNotify(error instanceof Error ? error.message : '复制失败', 'error');
      } finally {
        setBridgeBusy(false);
      }
    },
    [bridge.state, bridge.connection, onNotify],
  );

  /** 整批打 zip 放入剪贴板，保留相对子目录。targets 缺省用当前全部成功结果。 */
  const handleSendBatchToClipboard = useCallback(
    async (targets?: Row[]) => {
      if (bridge.state !== 'online' || !bridge.connection) return;
      const list = targets ?? successRows;
      if (list.length === 0) {
        onNotify('还没有可复制的结果', 'warning');
        return;
      }
      setBridgeBusy(true);
      try {
        const files = list
          .map((row) => {
            const blob = resultRefs.current.get(row.id);
            if (!blob) return null;
            return {
              name: joinPath(row.relativePath, row.outputName ?? row.file.name),
              blob,
            };
          })
          .filter((item): item is { name: string; blob: Blob } => item !== null);
        if (files.length === 0) {
          onNotify('还没有可复制的结果', 'warning');
          return;
        }
        const zip = await buildZip(files);
        await sendArchiveToClipboard(
          bridge.connection,
          zip.blob,
          `${batchFolderNameRef.current || '本批压缩'}_${clockForFile(new Date())}.zip`,
        );
        onNotify(`已把 ${files.length} 个文件打包放入剪贴板`, 'success');
      } catch (error) {
        onNotify(error instanceof Error ? error.message : '复制失败', 'error');
      } finally {
        setBridgeBusy(false);
      }
    },
    [bridge.state, bridge.connection, successRows, onNotify],
  );

  // 单张直贴的 ref 必须在 handleSendRowToClipboard 之后赋值（const 有 TDZ）
  sendRowsToClipboardRef.current = async (rows) => {
    /*
     * 「不自动下载」路径：失败必须往外抛，调用方才能回退到 ZIP 下载。
     * 因此不复用 handleSendRowToClipboard / handleSendBatchToClipboard ——
     * 它们内部吞掉异常并自己 toast，调用方看不出成败。
     */
    const connection = bridgeRef.current.connection;
    if (!connection) throw new Error('本地服务未连接');

    const files = rows
      .map((row) => {
        const blob = resultRefs.current.get(row.id);
        return blob ? { name: row.outputName ?? row.file.name, blob } : null;
      })
      .filter((item): item is { name: string; blob: Blob } => item !== null);
    if (files.length === 0) throw new Error('结果尚未生成');

    setBridgeBusy(true);
    try {
      if (files.length === 1) {
        // 单张：直接贴文件本身，不打 zip
        await sendFileToClipboard(connection, files[0].blob, files[0].name);
        onNotify(`「${files[0].name}」已放入文件剪贴板`, 'success');
      } else {
        // 多张：打 zip
        const zip = await buildZip(files);
        await sendArchiveToClipboard(
          connection,
          zip.blob,
          `${batchFolderNameRef.current || '本批压缩'}_${clockForFile(new Date())}.zip`,
        );
        onNotify(`已把 ${files.length} 个文件打包放入剪贴板`, 'success');
      }
    } finally {
      setBridgeBusy(false);
    }
  };

  /* ── 命令栏 ───────────────────────────────────────────────── */

  useEffect(() => {
    registerCommands([
      {
        id: 'add-files',
        label: '添加图片',
        icon: AddRegular,
        shortcut: 'Ctrl+O',
        appearance: 'primary',
        disabled: running,
        onClick: () => fileInputRef.current?.click(),
      },
      {
        id: 'add-folder',
        label: '选择文件夹',
        icon: FolderOpenRegular,
        disabled: running,
        onClick: () => void onPickFolder(),
      },
      {
        id: 'export-zip',
        label: '导出 ZIP',
        icon: DocumentArrowDownRegular,
        overflow: true,
        disabled: successRows.length === 0,
        onClick: () => void handleExportZip(),
      },
      {
        id: 'to-clipboard',
        label: '复制到文件剪贴板',
        icon: ClipboardPasteRegular,
        overflow: true,
        disabled: successRows.length === 0 || bridge.state !== 'online' || bridgeBusy,
        onClick: () => void handleSendToClipboard(),
      },
      {
        id: 'clear',
        label: '清空队列',
        icon: DeleteRegular,
        overflow: true,
        disabled: rows.length === 0 || running,
        onClick: () => {
          rowsRef.current.forEach((row) => row.previewUrl && URL.revokeObjectURL(row.previewUrl));
          resultRefs.current.clear();
          setRows([]);
        },
      },
    ]);
  }, [
    registerCommands,
    running,
    rows.length,
    successRows.length,
    bridge.state,
    bridgeBusy,
    runCompression,
    handleExportZip,
    handleSendToClipboard,
    onPickFolder,
  ]);

  useEffect(() => {
    if (running) {
      setStatus(`正在处理 ${progress.done}/${progress.total} · 并发 ${poolRef.current?.size ?? 0}`);
    } else if (rows.length === 0) {
      setStatus('就绪 · 拖入图片、文件夹，或按 Ctrl+V 粘贴');
    } else {
      setStatus(summarize(rows, progress.total));
    }
  }, [running, progress, rows, setStatus]);

  /* ── 派生视图 ─────────────────────────────────────────────── */

  const visibleRows = useMemo(() => {
    const filtered = rows.filter((row) => {
      if (filter !== 'all' && row.status !== filter) return false;
      if (query && !row.file.name.toLowerCase().includes(query.toLowerCase())) return false;
      return true;
    });

    return filtered.sort((a, b) => {
      switch (sortKey) {
        case 'size':
          return b.file.size - a.file.size;
        case 'result':
          return (b.outputBytes ?? 0) - (a.outputBytes ?? 0);
        case 'savings':
          return savingsOf(a) - savingsOf(b);
        case 'name':
        default:
          return a.file.name.localeCompare(b.file.name, 'zh-Hans-CN', { numeric: true });
      }
    });
  }, [rows, filter, query, sortKey]);

  /* ── 渲染 ─────────────────────────────────────────────────── */

  const asidePanel = (
    <aside className="tb-page__aside">
      {/* 1. 目标体积：分段控件在标题行右侧，下方是分辨率开关与回退值 */}
      <SettingsCard
        title="目标体积"
        action={
          <div className="tb-segmented" role="tablist" aria-label="目标体积模式">
            <button
              type="button"
              role="tab"
              className="tb-segmented__item"
              aria-selected={mode === 'filename'}
              onClick={() => switchMode('filename')}
            >
              文件名优先
              {mode === 'filename' && <span className="tb-segmented__bar" aria-hidden="true" />}
            </button>
            <button
              type="button"
              role="tab"
              className="tb-segmented__item"
              aria-selected={mode === 'manual'}
              onClick={() => switchMode('manual')}
            >
              手动控制
              {mode === 'manual' && <span className="tb-segmented__bar" aria-hidden="true" />}
            </button>
          </div>
        }
      >
        <SettingsRow label="分辨率自动匹配" hint="命中内置对照表时采用其目标体积">
          <Switch
            checked={useResolutionTable}
            onChange={(_, data) => {
              resolutionAutoDisabledRef.current = false;
              setUseResolutionTable(data.checked);
              // 用户自己动过就清掉「自动关闭」的来源标记
              saveCompressPreferences({
                useResolutionTable: data.checked,
                resTableAutoDisabled: false,
              });
            }}
          />
        </SettingsRow>
        <SettingsRow label="未识别到则压缩至">
          <div ref={targetKbWrapRef} style={{ display: 'contents' }}>
            <NumberField
              min={10}
              max={20000}
              value={mode === 'manual' ? manualKb : fallbackKb}
              defaultValue={DEFAULT_COMPRESS_PREFERENCES.fallbackKb}
              placeholder="请输入大小"
              invalidHint="目标大小不能为空"
              ariaLabel="未识别到则压缩至（KB）"
              contentAfter={<span>KB</span>}
              width={139}
              onEmptyChange={setTargetKbEmpty}
              onCommit={(next) => {
                if (mode === 'manual') {
                  setManualKb(next);
                  saveCompressPreferences({ manualKb: next });
                } else {
                  setFallbackKb(next);
                  saveCompressPreferences({ fallbackKb: next });
                }
              }}
            />
          </div>
        </SettingsRow>
      </SettingsCard>

      {/* 2. 快速手动控制：三个预设，选中即切到手动模式 */}
      <SettingsCard title="快速手动控制">
        <div className="tb-preset-row">
          {PRESETS.map((preset) => {
            const active = mode === 'manual' && manualKb === preset.kb;
            return (
              <Button
                key={preset.kb}
                className="tb-preset-btn"
                appearance={active ? 'primary' : 'outline'}
                onClick={() => {
                  switchMode('manual');
                  setManualKb(preset.kb);
                  saveCompressPreferences({ manualKb: preset.kb });
                }}
              >
                {preset.label}
              </Button>
            );
          })}
        </div>
      </SettingsCard>

      {/* 3. 处理选项 */}
      <SettingsCard title="处理选项">
        <SettingsRow label="PNG 转 JPG" hint="转为高质量 JPEG，通常能显著缩小">
          <Switch
            checked={convertPngToJpeg}
            onChange={(_, data) => {
              setConvertPngToJpeg(data.checked);
              saveCompressPreferences({ convertPngToJpeg: data.checked });
            }}
          />
        </SettingsRow>
        <SettingsRow label="超过 20MB 时尺寸减半" hint="分辨率减半并压缩到 20MB 以内，适合贴入企微">
          <Switch
            checked={halveLarge}
            onChange={(_, data) => {
              setHalveLarge(data.checked);
              saveCompressPreferences({ halveLarge: data.checked });
            }}
          />
        </SettingsRow>
        <SettingsRow label="清除文件名体积参数" hint="例如 logo-300KB.png → logo.png">
          <Switch
            checked={stripParams}
            onChange={(_, data) => {
              setStripParams(data.checked);
              saveCompressPreferences({ stripParams: data.checked });
            }}
          />
        </SettingsRow>
      </SettingsCard>

      {/* 本地服务在线时才出现：整批打 zip 放进剪贴板 */}
      {bridge.state === 'online' && (
        <SettingsCard
          title="文件剪贴板"
          action={
            <Switch
              checked={noAutoDownload}
              label="不自动下载"
              onChange={(_, data) => {
                setNoAutoDownload(data.checked);
                saveCompressPreferences({ noAutoDownload: data.checked });
              }}
            />
          }
        >
          <Button
            icon={<ClipboardPasteRegular />}
            disabled={bridgeBusy || successRows.length === 0}
            onClick={() => void handleSendBatchToClipboard()}
            style={{ width: '100%' }}
          >
            本批 {successRows.length} 个放入剪贴板
          </Button>
          <div className="tb-muted">
            {noAutoDownload
              ? '压缩后直接放入文件剪贴板：单张直贴，多张打 zip。不触发浏览器下载。'
              : '打包为 zip 放入系统剪贴板，可直接粘贴到资源管理器，保留目录结构。'}
          </div>
        </SettingsCard>
      )}

      {/* 4. 分辨率预设表：按宽度升序，斑马纹 */}
      {/* 4. 分辨率预设表：可折叠，按宽度升序，斑马纹 */}
      <SettingsCard
        title="分辨率预设表"
        action={
          <button
            type="button"
            className="tb-collapse-btn"
            aria-expanded={presetOpen}
            aria-label={presetOpen ? '折叠分辨率预设表' : '展开分辨率预设表'}
            onClick={togglePresetTable}
          >
            <ChevronDownRegular className="tb-collapse-btn__icon" data-open={presetOpen} />
          </button>
        }
      >
        {presetOpen && (
          <div className="tb-preset-table" role="table" aria-label="分辨率与目标体积对照">
            {SORTED_RESOLUTIONS.map((item, index) => (
              <div
                key={`${item.width}x${item.height}`}
                className="tb-preset-row-item"
                data-zebra={index % 2 === 0 ? 'true' : undefined}
                role="row"
              >
                <span>{item.width}×{item.height}</span>
                <span className="tb-preset-row-item__kb">{item.kb}KB</span>
              </div>
            ))}
          </div>
        )}
      </SettingsCard>

    </aside>
  );

  /**
   * 拖入反馈：全屏遮罩 + 中央投放框。
   * 只在拖入文件时出现，覆盖空态与队列态两种布局。
   */
  const dropOverlay = dragging ? (
    <div className="tb-drop-overlay" aria-hidden="true">
      <div className="tb-drop-overlay__box">
        <span className="tb-drop-overlay__icon">
          <ArrowDownloadRegular />
        </span>
        <div className="tb-drop-overlay__title">松开即可添加</div>
        <div className="tb-drop-overlay__hint">支持图片文件与整个文件夹，导入后自动开始压缩</div>
      </div>
    </div>
  ) : null;

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          if (event.target.files) handleFileList(event.target.files);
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
          if (event.target.files) {
            const files = Array.from(event.target.files).map((file) => ({
              file,
              relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
            }));
            void addFiles(files);
          }
          event.target.value = '';
        }}
      />

      {rows.length === 0 ? (
        <div className="tb-page">
          <div className="tb-page__main">
            <div className="tb-surface">
              <div className="tb-surface__body" style={{ padding: 0 }}>
                <EmptyState
                  icon={<AddRegular />}
                  title="把图片/文件夹拖进来，自动开始压缩"
                  text={
                    <>
                      支持 JPG / PNG / WebP，整页任意位置都可拖入。导入后立即按文件名规则、分辨率对照表或
                      下方设置的统一目标自动压缩。
                      {!support.directoryPicker && ' 当前浏览器不支持目录写入，结果将打包为 ZIP。'}
                    </>
                  }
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
                      <Button
                        appearance="subtle"
                        icon={<QuestionCircleRegular />}
                        onClick={() => setHelpOpen(true)}
                      >
                        处理规则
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
            {running && (
              <div className="tb-surface">
                <div className="tb-surface__body">
                  <ProgressBar
                    value={(progress.done / Math.max(1, progress.total)) * 100}
                    label={`正在压缩 ${progress.done} / ${progress.total}`}
                    detail={`并发 ${poolRef.current?.size ?? 0}`}
                  />
                </div>
              </div>
            )}

            <div className="tb-surface">
              {/* 队列工具条：无标题、无「开始」（导入即自动压缩） */}
              <div className="tb-toolbar tb-queue-toolbar">
                <SearchBox
                  size="small"
                  placeholder="搜索文件名"
                  value={query}
                  onChange={(_, data) => setQuery(data.value)}
                  style={{ width: 170 }}
                />
                <Select
                  size="small"
                  value={filter}
                  onChange={(_, data) => setFilter(data.value as typeof filter)}
                  aria-label="按状态筛选"
                  style={{ width: 118 }}
                >
                  <option value="all">全部状态</option>
                  <option value="pending">等待</option>
                  <option value="done">已压缩</option>
                  <option value="skipped">已达标</option>
                  <option value="kept">保留原图</option>
                  <option value="error">失败</option>
                </Select>
                <div className="tb-toolbar__spacer" />
                <span className="tb-muted">{rows.length} 张</span>
                <Button
                  size="small"
                  icon={<ArrowSyncRegular />}
                  disabled={running || rows.every((row) => row.status !== 'error')}
                  onClick={() => runCompression(rows.filter((row) => row.status === 'error'))}
                >
                  重试失败
                </Button>
                {running && (
                  <Button size="small" icon={<DismissRegular />} onClick={handleCancel}>
                    取消
                  </Button>
                )}
              </div>

              <div className="tb-tablewrap">
                <table className="tb-table">
                  <thead>
                    <tr>
                      <th scope="col" style={{ width: 34 }} />
                      <SortHeader label="文件名" active={sortKey === 'name'} onClick={() => setSortKey('name')} />
                      <th scope="col">分辨率</th>
                      <SortHeader label="原始" active={sortKey === 'size'} onClick={() => setSortKey('size')} />
                      <th scope="col">目标</th>
                      <SortHeader label="结果" active={sortKey === 'result'} onClick={() => setSortKey('result')} />
                      <SortHeader label="节省" active={sortKey === 'savings'} onClick={() => setSortKey('savings')} />
                      <th scope="col">状态</th>
                      {/* 本地服务离线时整列不渲染 */}
                      {bridge.state === 'online' && (
                        <th scope="col" style={{ width: 44 }} aria-label="复制到剪贴板" />
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => {
                      const savings = savingsOf(row);
                      const isResult = row.status === 'done' || row.status === 'kept' || row.status === 'skipped';
                      return (
                        <tr
                          key={row.id}
                          data-state={row.status === 'error' ? 'error' : undefined}
                          onClick={() => setPreviewRow(row)}
                          tabIndex={0}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') setPreviewRow(row);
                          }}
                          style={{ cursor: 'pointer' }}
                        >
                          <td>
                            {row.previewUrl ? (
                              <img className="tb-thumb" src={row.previewUrl} alt="" loading="lazy" />
                            ) : (
                              <div className="tb-thumb" />
                            )}
                          </td>
                          <td>
                            <div className="tb-cell-file">
                              <div style={{ minWidth: 0 }}>
                                <div className="tb-cell-file__name" title={row.file.name}>
                                  {row.file.name}
                                </div>
                                <div className="tb-cell-file__meta">{targetDetail(row)}</div>
                              </div>
                            </div>
                          </td>
                          <td className="tb-num">
                            {row.width > 0 ? `${row.width}×${row.height}` : '—'}
                          </td>
                          <td className="tb-num">{formatBytesCompact(row.file.size)}</td>
                          <td className="tb-num">
                            {row.halvedForPaste ? '20 MB' : `${row.target.kb} KB`}
                          </td>
                          <td className="tb-num">
                            {isResult || row.status === 'skipped' ? formatBytesCompact(row.outputBytes ?? 0) : '—'}
                          </td>
                          <td className={savings > 0 ? 'tb-savings tb-num' : 'tb-num'}>
                            {isResult ? (savings > 0 ? formatPercent(savings) : '0%') : '—'}
                          </td>
                          <td>
                            {row.status === 'running' ? (
                              <Spinner size="extra-tiny" label="处理中" />
                            ) : (
                              <Tooltip
                                content={row.error ?? row.note ?? STATUS_LABELS[row.status].text}
                                relationship="description"
                              >
                                <Badge tone={STATUS_LABELS[row.status].tone}>
                                  {STATUS_LABELS[row.status].text}
                                </Badge>
                              </Tooltip>
                            )}
                          </td>
                          {bridge.state === 'online' && (
                            <td style={{ width: 44 }}>
                              <Tooltip content="放到文件剪贴板" relationship="label">
                                <Button
                                  size="small"
                                  appearance="subtle"
                                  icon={<ClipboardPasteRegular />}
                                  disabled={bridgeBusy}
                                  aria-label={`把 ${row.file.name} 复制到文件剪贴板`}
                                  onClick={(event) => {
                                    // 阻止冒泡，避免同时打开预览弹窗
                                    event.stopPropagation();
                                    void handleSendRowToClipboard(row);
                                  }}
                                />
                              </Tooltip>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                    {visibleRows.length === 0 && (
                      <tr>
                        <td colSpan={bridge.state === 'online' ? 9 : 8} style={{ padding: 28, textAlign: 'center', color: 'var(--colorNeutralForeground3)' }}>
                          没有符合筛选条件的图片
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="tb-surface__body" style={{ paddingTop: 10 }}>
                <DropZone
                  compact
                  icon={<AddRegular />}
                  title="继续添加图片或文件夹"
                  hint="拖放到页面任意位置，或 Ctrl+V 粘贴"
                  onClick={() => fileInputRef.current?.click()}
                  onDropFiles={(files) => handleFileList(files)}
                />
              </div>
            </div>
          </div>
          {asidePanel}
        </div>
      )}

      {dropOverlay}

      {/*
        文件夹覆盖确认：拖入文件夹时出现。
        确认后把图片加入队列，压缩完成直接写回原目录。
      */}
      <Dialog
        open={Boolean(pendingFolder)}
        onOpenChange={(_, data) => {
          if (!data.open) setPendingFolder(null);
        }}
        modalType="modal"
      >
        <DialogSurface style={{ maxWidth: 640 }}>
          <DialogBody>
            <DialogTitle>覆盖原文件夹？</DialogTitle>
            <DialogContent>
              <div className="tb-stack">
                <div>
                  即将处理 <strong>{pendingFolder?.files.length ?? 0}</strong> 张图片，
                  压缩结果会
                  <strong>直接覆盖</strong>原文件夹中的同名文件。
                </div>
                <Notice tone="warning">
                  覆盖后原图不可恢复。若只想拿到压缩结果、不改动原文件夹，请选择「不压缩，并下载 zip 包」。
                </Notice>
              </div>
            </DialogContent>
            <DialogActions>
              <div className="tb-confirm-actions">
                <Button
                  size="large"
                  onClick={() => {
                    // 取消：改为 ZIP 输出，避免用户白拖一次
                    const pending = pendingFolder;
                    setPendingFolder(null);
                    if (!pending) return;
                    autoOutputRef.current = { kind: 'zip' };
                    void addFiles(pending.files, { folderName: pending.name });
                  }}
                >
                  不压缩，并下载 zip 包
                </Button>
                {bridge.state === 'online' && (
                  <Button
                    size="large"
                    icon={<ClipboardPasteRegular />}
                    onClick={() => {
                      const pending = pendingFolder;
                      setPendingFolder(null);
                      if (!pending) return;
                      autoOutputRef.current = { kind: 'clipboard' };
                      void addFiles(pending.files, { folderName: pending.name });
                    }}
                  >
                    压缩后放入剪贴板
                  </Button>
                )}
                <Button
                  size="large"
                  appearance="primary"
                  onClick={() => {
                    const pending = pendingFolder;
                    setPendingFolder(null);
                    if (!pending) return;
                    // 覆盖原文件夹的同时，也把整批结果放进系统剪贴板
                    autoOutputRef.current = { kind: 'overwrite', dir: pending.dir, alsoClipboard: true };
                    void addFiles(pending.files, { folderName: pending.name });
                  }}
                >
                  覆盖原文件夹
                </Button>
              </div>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      <PreviewDialog row={previewRow} onClose={() => setPreviewRow(null)} />
      <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} support={support} />
    </>
  );
}

/* ── 子组件 ───────────────────────────────────────────────── */

function SortHeader({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <th scope="col" aria-sort={active ? 'descending' : 'none'}>
      <button type="button" className="tb-th-button" onClick={onClick}>
        {label}
        {active && <span aria-hidden="true">↓</span>}
      </button>
    </th>
  );
}

function PreviewDialog({ row, onClose }: { row: Row | null; onClose: () => void }) {
  /**
   * 悬浮放大镜：鼠标移到任一侧图片上时，在该位置浮出一个 100% 原像素的小窗，
   * 左右两侧共用同一个取样坐标，便于逐像素比对压缩前后的差异。
   */
  const [loupe, setLoupe] = useState<{
    /** 图片容器相对视口的位置与尺寸 */
    rect: DOMRect;
    /** 鼠标在图片上的相对位置 0–1 */
    fx: number;
    fy: number;
  } | null>(null);

  if (!row) return null;
  const savings = savingsOf(row);
  const originalUrl = row.previewUrl;
  const outputUrl = row.outputUrl;

  const LOUPE = 168;
  const ZOOM = 1;

  const handleLoupeMove = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.currentTarget.getBoundingClientRect();
    setLoupe({
      rect: target,
      fx: Math.min(1, Math.max(0, (event.clientX - target.left) / target.width)),
      fy: Math.min(1, Math.max(0, (event.clientY - target.top) / target.height)),
    });
  };

  return (
    <Dialog open onOpenChange={(_, data) => !data.open && onClose()}>
      <DialogSurface style={{ maxWidth: 960 }}>
        <DialogBody>
          <DialogTitle>{row.file.name}</DialogTitle>
          <DialogContent>
            <div className="tb-compare">
              <div className="tb-compare__pane">
                <div className="tb-compare__head">
                  <span>原始</span>
                  <span>
                    {row.width}×{row.height} · {formatBytes(row.file.size)}
                  </span>
                </div>
                <div
                  className="tb-compare__img"
                  onMouseMove={handleLoupeMove}
                  onMouseLeave={() => setLoupe(null)}
                >
                  {originalUrl ? (
                    <img src={originalUrl} alt="原始图片" draggable={false} />
                  ) : (
                    <span className="tb-muted">无法解码</span>
                  )}
                </div>
              </div>
              <div className="tb-compare__pane">
                <div className="tb-compare__head">
                  <span>输出</span>
                  <span>
                    {row.outputBytes ? formatBytes(row.outputBytes) : '—'}
                    {savings > 0 ? ` · ${formatPercent(savings)}` : ''}
                  </span>
                </div>
                <div
                  className="tb-compare__img"
                  onMouseMove={handleLoupeMove}
                  onMouseLeave={() => setLoupe(null)}
                >
                  {outputUrl ? (
                    <img src={outputUrl} alt="压缩结果" draggable={false} />
                  ) : originalUrl ? (
                    <img src={originalUrl} alt="输出预览（尚未处理，显示原图）" style={{ opacity: 0.85 }} draggable={false} />
                  ) : (
                    <span className="tb-muted">—</span>
                  )}
                </div>
              </div>
            </div>

            <p className="tb-muted" style={{ margin: '8px 0 0', fontSize: 'var(--fontSizeBase100)' }}>
              鼠标移到图上可 100% 查看像素细节，左右两侧同步取样同一位置。
            </p>

            <div className="tb-stack" style={{ marginTop: 14, gap: 6 }}>
              <div className="tb-row">
                <span className="tb-muted" style={{ minWidth: 90 }}>
                  目标体积
                </span>
                <span>
                  {row.halvedForPaste
                    ? `20 MB（超大图上限，已忽略 ${row.target.kb} KB 目标）`
                    : `${row.target.kb} KB · ${targetDetail(row)}`}
                </span>
              </div>
              <div className="tb-row">
                <span className="tb-muted" style={{ minWidth: 90 }}>
                  输出文件名
                </span>
                <span className="tb-mono">{row.outputName ?? row.file.name}</span>
              </div>
              {row.quality !== null && row.quality !== undefined && (
                <div className="tb-row">
                  <span className="tb-muted" style={{ minWidth: 90 }}>
                    质量 / 缩放
                  </span>
                  <span>
                    {row.quality !== null ? row.quality.toFixed(2) : '—'} · {(row.scale ?? 1).toFixed(2)}×
                  </span>
                </div>
              )}
            </div>
          </DialogContent>
          <DialogActions>
            <Button size="large" appearance="primary" onClick={onClose}>
              关闭
            </Button>
          </DialogActions>
        </DialogBody>

      {/* 100% 双联放大镜挂到 body 上：同一点位同时显示原始与输出，避免被对话框裁切 */}
      {createPortal(
        loupe && (
          <div
            className="tb-loupe"
            aria-hidden="true"
            style={{
              left: Math.min(
                window.innerWidth - LOUPE * 2 - 12 - 16,
                loupe.rect.left + loupe.fx * loupe.rect.width + 16,
              ),
              top: Math.min(
                window.innerHeight - LOUPE - 16,
                loupe.rect.top + loupe.fy * loupe.rect.height + 16,
              ),
            }}
          >
            <div className="tb-loupe__pair">
              {[
                { src: originalUrl, label: '原始', ok: Boolean(originalUrl) },
                { src: outputUrl ?? originalUrl, label: outputUrl ? '输出' : '输出（未处理）', ok: Boolean(outputUrl ?? originalUrl) },
              ].map((pane) => (
                <div className="tb-loupe__half" key={pane.label}>
                  <div
                    className="tb-loupe__canvas"
                    style={{
                      width: LOUPE,
                      height: LOUPE,
                      backgroundImage: pane.ok ? `url(${pane.src})` : undefined,
                      backgroundSize: `${row.width * ZOOM}px ${row.height * ZOOM}px`,
                      backgroundPosition: `${-loupe.fx * row.width * ZOOM + LOUPE / 2}px ${-loupe.fy * row.height * ZOOM + LOUPE / 2}px`,
                    }}
                  />
                  <span className="tb-loupe__label">{pane.label} · 100%</span>
                </div>
              ))}
            </div>
            <span className="tb-loupe__coords">
              {Math.round(loupe.fx * row.width)}, {Math.round(loupe.fy * row.height)}
            </span>
          </div>
        ),
        document.body,
      )}

      </DialogSurface>
    </Dialog>
  );
}

function HelpDialog({
  open,
  onClose,
  support,
}: {
  open: boolean;
  onClose: () => void;
  support: { directoryPicker: boolean; fileSystemAccess: boolean };
}) {
  return (
    <Dialog open={open} onOpenChange={(_, data) => !data.open && onClose()}>
      <DialogSurface style={{ maxWidth: 640 }}>
        <DialogBody>
          <DialogTitle>处理规则</DialogTitle>
          <DialogContent>
            <div className="tb-stack">
              <div>
                <strong>文件名优先</strong>
                <ul className="tb-list">
                  <li>含 <code>预览</code> → 20 MB</li>
                  <li>含 <code>落地页</code> → 2 MB</li>
                  <li>形如 <code>-300KB</code> / <code>_0.5MB</code> → 对应体积（1 MB = 1000 KB）</li>
                  <li>其余走分辨率对照表，仍未命中则用回退值</li>
                </ul>
              </div>
              <div>
                <strong>分辨率对照表</strong>
                <div className="tb-muted" style={{ marginBottom: 6 }}>
                  匹配时忽略朝向（横图与竖图视为同一条）。
                </div>
                <div className="tb-mono" style={{ lineHeight: 1.8 }}>
                  {RESOLUTION_TARGETS.map((item) => (
                    <div key={`${item.width}x${item.height}`}>
                      {item.width}×{item.height} → {item.kb} KB
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <strong>输出方式</strong>
                <ul className="tb-list">
                  <li>拖入图片文件 → 压缩后自动下载 ZIP</li>
                  <li>拖入文件夹 → 确认后覆盖原目录（PNG 转 JPG 会移除旧文件）</li>
                  <li>浏览器不支持目录写入时，一律改为 ZIP 下载</li>
                </ul>
              </div>
              <div>
                <strong>浏览器能力</strong>
                <ul className="tb-list">
                  <li>目录选择与写回：{support.directoryPicker ? '可用' : '不可用（请用 Chrome / Edge）'}</li>
                  <li>压缩线程：OffscreenCanvas（{navigator.hardwareConcurrency ?? 4} 逻辑核心）</li>
                </ul>
              </div>
              <Notice tone="neutral">
                已小于目标体积的图片会被跳过；压缩后反而更大的结果会自动保留原图，避免画质下降又变胖。
              </Notice>
            </div>
          </DialogContent>
          <DialogActions>
            <Button size="large" appearance="primary" onClick={onClose}>
              了解
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/* ── 工具函数 ─────────────────────────────────────────────── */

/** 节省百分比（正数表示省下的比例）。体积变大时返回 0。 */
function savingsOf(row: Row): number {
  if (!row.outputBytes) return 0;
  // savingsPercent 返回负值表示缩小，取反后才是「省了多少」
  const saved = -savingsPercent(row.file.size, row.outputBytes);
  return saved > 0 ? saved : 0;
}

function targetDetail(row: Row): string {
  const match = matchFilenameTarget(row.file.name);
  switch (row.target.source) {
    case 'filename-keyword':
      return `文件名关键词 · ${row.target.detail ?? ''}`;
    case 'filename-param':
      return `文件名参数 · ${row.target.detail ?? ''}`;
    case 'resolution':
      return `分辨率表 · ${row.target.detail ?? ''}`;
    case 'manual':
    case 'preset':
      return `统一目标 · ${row.target.kb} KB`;
    case 'fallback':
      return match ? '回退值' : `回退值 · ${row.target.kb} KB`;
    default:
      return '—';
  }
}

function joinPath(relative: string, name: string): string {
  const lastSlash = relative.lastIndexOf('/');
  if (lastSlash < 0) return name;
  return `${relative.slice(0, lastSlash + 1)}${name}`;
}

/** 本地服务只接受 JPEG，未压缩的其它格式先转码。 */
async function toJpegBlob(file: File): Promise<Blob> {
  if (file.type === 'image/jpeg') return file;
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.95),
  );
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) throw new Error('转码失败');
  return blob;
}

/** 把任意图片名规范成 .jpg，与转码后的实际格式一致。 */
function jpegName(name: string): string {
  return `${name.replace(/\.[^.]+$/, '')}.jpg`;
}

async function walkDirectory(
  dir: FileSystemDirectoryHandle,
  prefix: string,
  out: { file: File; relativePath: string }[],
): Promise<void> {
  // @ts-expect-error Chromium 支持异步迭代器，TS DOM 类型未覆盖
  for await (const entry of dir.values()) {
    if (entry.kind === 'file') {
      const handle = entry as FileSystemFileHandle;
      const file = await handle.getFile();
      if (/\.(jpe?g|png|webp)$/i.test(file.name)) {
        out.push({ file, relativePath: `${prefix}${file.name}` });
      }
    } else if (entry.kind === 'directory') {
      await walkDirectory(entry as FileSystemDirectoryHandle, `${prefix}${entry.name}/`, out);
    }
  }
}

/**
 * 从拖放的 DataTransferItem 条目递归收集图片。
 * 目录用 FileSystemDirectoryEntry.createReader() 逐批读取（readEntries 每次最多 100 项）。
 */
async function collectDroppedEntries(
  entries: FileSystemEntry[],
): Promise<{ file: File; relativePath: string }[]> {
  const out: { file: File; relativePath: string }[] = [];

  const readFile = (entry: FileSystemFileEntry): Promise<File> =>
    new Promise((resolve, reject) => entry.file(resolve, reject));

  const readAllDirEntries = (dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> =>
    new Promise((resolve, reject) => {
      const reader = dir.createReader();
      const all: FileSystemEntry[] = [];
      // readEntries 一次最多返回 100 条，需循环读到空数组为止
      const next = () => {
        reader.readEntries((batch) => {
          if (batch.length === 0) {
            resolve(all);
            return;
          }
          all.push(...batch);
          next();
        }, reject);
      };
      next();
    });

  /**
   * 递归收集。depth 用于跳过顶层目录名：
   * 写回时 root 句柄就是被拖入的那个文件夹本身，
   * 若把它的名字也拼进相对路径，就会在源目录下再建一层同名文件夹。
   */
  const walk = async (entry: FileSystemEntry, prefix: string, depth: number): Promise<void> => {
    if (entry.isFile) {
      const file = await readFile(entry as FileSystemFileEntry);
      if (/\.(jpe?g|png|webp)$/i.test(file.name) || file.type.startsWith('image/')) {
        out.push({ file, relativePath: `${prefix}${file.name}` });
      }
      return;
    }
    if (entry.isDirectory) {
      const children = await readAllDirEntries(entry as FileSystemDirectoryEntry);
      // 顶层目录（depth 0）不参与路径，只作为 root 本身
      const nextPrefix = depth === 0 ? prefix : `${prefix}${entry.name}/`;
      for (const child of children) {
        await walk(child, nextPrefix, depth + 1);
      }
    }
  };

  for (const entry of entries) {
    await walk(entry, '', 0);
  }
  return out;
}

function summarize(rows: Row[], _total: number): string {
  const done = rows.filter((row) => row.status === 'done').length;
  const skipped = rows.filter((row) => row.status === 'skipped').length;
  const failed = rows.filter((row) => row.status === 'error').length;
  const original = rows.reduce((sum, row) => sum + row.file.size, 0);
  const result = rows.reduce((sum, row) => sum + (row.outputBytes ?? row.file.size), 0);
  const saved = Math.max(0, original - result);
  return `${rows.length} 张 · 完成 ${done} · 跳过 ${skipped} · 失败 ${failed} · 已节省 ${formatBytes(saved)}`;
}

