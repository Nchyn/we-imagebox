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

export function loadProcessingDefaults(): ProcessingDefaults {
  const raw = readSetting<Partial<ProcessingDefaults>>('settings.processing', {});
  return {
    fallbackKb: clampNumber(raw.fallbackKb, 10, 20000, DEFAULT_PROCESSING.fallbackKb),
    stitchMaxEdge: clampNumber(raw.stitchMaxEdge, 1000, 16000, DEFAULT_PROCESSING.stitchMaxEdge),
  };
}

export function saveProcessingDefaults(value: ProcessingDefaults): void {
  writeSetting('settings.processing', value);
}

export function loadBridgeAddress(): string {
  return readSetting<string>('settings.bridgeAddress', '');
}

export function saveBridgeAddress(value: string): void {
  writeSetting('settings.bridgeAddress', value);
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}
