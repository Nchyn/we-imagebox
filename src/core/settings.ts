import { readSetting, writeSetting } from './storage';

export type ThemePreference = 'system' | 'light' | 'dark';

export interface ProcessingDefaults {
  /** 文件名规则无法命中时的回退目标（KB） */
  fallbackKb: number;
  /** 拼接工具最大边长 */
  stitchMaxEdge: number;
}

export const DEFAULT_PROCESSING: ProcessingDefaults = {
  fallbackKb: 300,
  stitchMaxEdge: 8000,
};
export function loadTheme(): ThemePreference {
  const raw = readSetting<string>('ui.theme', 'system');
  return raw === 'light' || raw === 'dark' ? raw : 'system';
}

export function saveTheme(value: ThemePreference): void {
  writeSetting('ui.theme', value);
}

/** 拼接结果的背景：auto 跟随应用主题 */
export type StitchBackground = 'dark' | 'light' | 'auto';

export function loadStitchBackground(): StitchBackground {
  const raw = readSetting<string>('ui.stitchBackground', 'auto');
  return raw === 'dark' || raw === 'light' ? raw : 'auto';
}

export function saveStitchBackground(value: StitchBackground): void {
  writeSetting('ui.stitchBackground', value);
}

/**
 * 与工具无关的兜底值。fallbackKb 现在由 CompressPreferences 持久化，
 * 这里只保留「最大边长」这类不暴露给用户的内部常量。
 */
export function loadProcessingDefaults(): ProcessingDefaults {
  const raw = readSetting<Partial<ProcessingDefaults>>('settings.processing', {});
  return {
    fallbackKb: clampNumber(raw.fallbackKb, 10, 20000, DEFAULT_PROCESSING.fallbackKb),
    stitchMaxEdge: clampNumber(raw.stitchMaxEdge, 1000, 16000, DEFAULT_PROCESSING.stitchMaxEdge),
  };
}

export function loadBridgeAddress(): string {
  return readSetting<string>('settings.bridgeAddress', '');
}

export function saveBridgeAddress(value: string): void {
  writeSetting('settings.bridgeAddress', value);
}

/* ── 图片拼接：参数偏好 ─────────────────────────────────────── */

export type StitchGroupMode = 'by-height' | 'single-row' | 'grid';

export interface StitchPreferences {
  mode: StitchGroupMode;
  gap: number;
  margin: number;
  showLabels: boolean;
  columns: number;
}

export const DEFAULT_STITCH_PREFERENCES: StitchPreferences = {
  mode: 'by-height',
  gap: 15,
  margin: 15,
  showLabels: true,
  columns: 3,
};

export function loadStitchPreferences(): StitchPreferences {
  const raw = readSetting<Partial<StitchPreferences>>('settings.stitch', {});
  const mode: StitchGroupMode =
    raw.mode === 'single-row' || raw.mode === 'grid' || raw.mode === 'by-height'
      ? raw.mode
      : DEFAULT_STITCH_PREFERENCES.mode;
  return {
    mode,
    gap: clampNumber(raw.gap, 0, 200, DEFAULT_STITCH_PREFERENCES.gap),
    margin: clampNumber(raw.margin, 0, 400, DEFAULT_STITCH_PREFERENCES.margin),
    showLabels:
      typeof raw.showLabels === 'boolean' ? raw.showLabels : DEFAULT_STITCH_PREFERENCES.showLabels,
    columns: clampNumber(raw.columns, 1, 10, DEFAULT_STITCH_PREFERENCES.columns),
  };
}

/** 只写变化的部分，避免调用方每次传全量。 */
export function saveStitchPreferences(patch: Partial<StitchPreferences>): void {
  writeSetting('settings.stitch', { ...loadStitchPreferences(), ...patch });
}

/* ── 批量压缩：参数偏好 ─────────────────────────────────────── */

export type CompressTargetMode = 'filename' | 'manual' | 'preset';

export interface CompressPreferences {
  mode: CompressTargetMode;
  /** 手动控制模式下统一的目标体积（KB） */
  manualKb: number;
  /** 文件名规则未命中时的回退目标（KB） */
  fallbackKb: number;
  useResolutionTable: boolean;
  /**
   * 「分辨率自动匹配」是否是被切到手动模式时自动关掉的。
   * 只有这种情况，切回文件名优先才自动恢复；用户手动关掉的不动。
   * 需要持久化，否则刷新后切回文件名优先会漏掉恢复动作。
   */
  resTableAutoDisabled: boolean;
  convertPngToJpeg: boolean;
  halveLarge: boolean;
  /**
   * 不自动下载：压缩完成后直接把结果放进文件剪贴板，不触发 ZIP 下载。
   * 单张直贴、多张打 zip；文件夹拖入的覆盖流程不受此项影响。
   */
  noAutoDownload: boolean;
  stripParams: boolean;
  /** 分辨率预设表是否展开（纯展示偏好） */
  presetOpen: boolean;
}

export const DEFAULT_COMPRESS_PREFERENCES: CompressPreferences = {
  mode: 'filename',
  manualKb: 300,
  fallbackKb: 300,
  useResolutionTable: true,
  resTableAutoDisabled: false,
  convertPngToJpeg: true,
  halveLarge: false,
  noAutoDownload: false,
  stripParams: false,
  presetOpen: false,
};

export function loadCompressPreferences(): CompressPreferences {
  const raw = readSetting<Partial<CompressPreferences>>('settings.compress', {});
  const bool = (value: unknown, fallback: boolean) =>
    typeof value === 'boolean' ? value : fallback;
  const mode: CompressTargetMode =
    raw.mode === 'manual' || raw.mode === 'preset' ? raw.mode : 'filename';
  return {
    mode,
    manualKb: clampNumber(raw.manualKb, 10, 20000, DEFAULT_COMPRESS_PREFERENCES.manualKb),
    fallbackKb: clampNumber(raw.fallbackKb, 10, 20000, DEFAULT_COMPRESS_PREFERENCES.fallbackKb),
    useResolutionTable: bool(
      raw.useResolutionTable,
      DEFAULT_COMPRESS_PREFERENCES.useResolutionTable,
    ),
    resTableAutoDisabled: bool(
      raw.resTableAutoDisabled,
      DEFAULT_COMPRESS_PREFERENCES.resTableAutoDisabled,
    ),
    convertPngToJpeg: bool(
      raw.convertPngToJpeg,
      DEFAULT_COMPRESS_PREFERENCES.convertPngToJpeg,
    ),
    halveLarge: bool(raw.halveLarge, DEFAULT_COMPRESS_PREFERENCES.halveLarge),
    noAutoDownload: bool(
      raw.noAutoDownload,
      DEFAULT_COMPRESS_PREFERENCES.noAutoDownload,
    ),
    stripParams: bool(raw.stripParams, DEFAULT_COMPRESS_PREFERENCES.stripParams),
    presetOpen: bool(raw.presetOpen, DEFAULT_COMPRESS_PREFERENCES.presetOpen),
  };
}

export function saveCompressPreferences(patch: Partial<CompressPreferences>): void {
  writeSetting('settings.compress', { ...loadCompressPreferences(), ...patch });
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}
