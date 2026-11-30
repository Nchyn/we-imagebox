/**
 * 图片处理工具的偏好持久化（toolbox.processor.*）。
 * 水印的位图不持久化：图片水印存 dataUrl，加载后按需解码。
 */

import { readSetting, writeSetting } from '../../core/storage';
import type { FlipMode } from '../../core/image/geometry';
import type { WatermarkMode, WatermarkPosition } from '../../core/image/watermark';

export interface ProcessorModules {
  format: boolean;
  size: boolean;
  transform: boolean;
  watermark: boolean;
  trim: boolean;
  rename: boolean;
}

export interface ResizePref {
  /** 'auto' 或数字字符串 */
  width: string;
  height: string;
  percent: string;
  /** 锁定比例：宽高都填时等比适配而非拉伸（默认 true） */
  lockAspect?: boolean;
}

export interface TrimPref {
  ratio: boolean;
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface RenamePref {
  /** 匹配串（支持正则），空 = 整名替换 */
  match: string;
  /** 命名文本，可含 {name} / {n} / {N} */
  renameTo: string;
  startNumber: number;
  stopNumber: number;
  /** 清除文件名中的体积参数（-300KB 等） */
  stripSizeParam: boolean;
}

export interface TextWatermarkPref {
  id: string;
  kind: 'text';
  /** 自由坐标（0~1）；未设置时回落到 position 九宫格 */
  x?: number;
  y?: number;
  content: string;
  fontFamily: string;
  fontSize: number;
  color: string;
  opacity: number;
  rotation: number;
  mode: WatermarkMode;
  position: WatermarkPosition;
  repeatGap: number;
  ratioWidthPct: number;
}

export interface ImageWatermarkPref {
  id: string;
  kind: 'image';
  /** 自由坐标（0~1）；未设置时回落到 position 九宫格 */
  x?: number;
  y?: number;
  name: string;
  /** PNG dataUrl（持久化用） */
  dataUrl: string;
  scale: number;
  opacity: number;
  rotation: number;
  mode: WatermarkMode;
  position: WatermarkPosition;
  repeatGap: number;
  ratioWidthPct: number;
}

export type WatermarkPref = TextWatermarkPref | ImageWatermarkPref;

export interface ProcessorPreferences {
  modules: ProcessorModules;
  format: 'jpg' | 'png' | 'webp';
  quality: number;
  fixedSize: boolean;
  targetKb: number;
  resize: ResizePref;
  rotate: 0 | 90 | 180 | 270;
  flip: FlipMode;
  trim: TrimPref;
  rename: RenamePref;
  watermarks: WatermarkPref[];
  autoDownload: boolean;
}

const STORAGE_KEY = 'processor.options';

export const DEFAULT_PREFERENCES: ProcessorPreferences = {
  modules: {
    format: true,
    size: true,
    transform: true,
    watermark: true,
    trim: true,
    rename: true,
  },
  format: 'jpg',
  quality: 85,
  fixedSize: false,
  targetKb: 300,
  resize: { width: 'auto', height: 'auto', percent: 'auto', lockAspect: true },
  rotate: 0,
  flip: 'no',
  trim: { ratio: false, top: 0, bottom: 0, left: 0, right: 0 },
  rename: {
    match: '',
    renameTo: '',
    startNumber: 1,
    stopNumber: 1,
    stripSizeParam: true,
  },
  watermarks: [],
  autoDownload: true,
};

export function loadProcessorPreferences(): ProcessorPreferences {
  const saved = readSetting<Partial<ProcessorPreferences>>(STORAGE_KEY, {});
  return {
    ...DEFAULT_PREFERENCES,
    ...saved,
    modules: { ...DEFAULT_PREFERENCES.modules, ...(saved.modules ?? {}) },
    resize: { ...DEFAULT_PREFERENCES.resize, ...(saved.resize ?? {}) },
    trim: { ...DEFAULT_PREFERENCES.trim, ...(saved.trim ?? {}) },
    rename: { ...DEFAULT_PREFERENCES.rename, ...(saved.rename ?? {}) },
    watermarks: Array.isArray(saved.watermarks) ? saved.watermarks : [],
  };
}

export function saveProcessorPreferences(prefs: ProcessorPreferences): void {
  writeSetting(STORAGE_KEY, prefs);
}
