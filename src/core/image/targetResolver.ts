import { matchFilenameTarget } from './filename';
import { matchResolution } from './resolutionTargets';

export type TargetMode = 'filename' | 'manual' | 'preset';

export interface TargetOptions {
  mode: TargetMode;
  /** 手动 / 预设模式下使用的统一目标（KB） */
  manualKb: number;
  /** 文件名与分辨率都未命中时的回退值（KB） */
  fallbackKb: number;
  /** 是否启用分辨率表匹配 */
  useResolutionTable: boolean;
}

export type TargetSource =
  | 'filename-keyword'
  | 'filename-param'
  | 'resolution'
  | 'manual'
  | 'preset'
  | 'fallback';

export interface ResolvedTarget {
  kb: number;
  source: TargetSource;
  /** 命中细节，用于 UI 解释 */
  detail?: string;
}

export interface TargetInput {
  fileName: string;
  width: number;
  height: number;
}

/**
 * 解析单个文件的目标体积。
 * 文件名模式：关键词 → 体积参数 → 分辨率表 → 回退值。
 * 手动 / 预设模式：统一值，或（启用分辨率表时）分辨率 → 统一值。
 */
export function resolveTarget(input: TargetInput, options: TargetOptions): ResolvedTarget {
  if (options.mode === 'filename') {
    const matched = matchFilenameTarget(input.fileName);
    if (matched) {
      return {
        kb: matched.kb,
        source: matched.source === 'size-param' ? 'filename-param' : 'filename-keyword',
        detail: matched.token,
      };
    }
  }

  const uniformKb = options.mode === 'preset' ? options.manualKb : options.manualKb;

  if (options.useResolutionTable) {
    const kb = matchResolution(input.width, input.height);
    if (kb !== null) {
      return {
        kb,
        source: 'resolution',
        detail: `${Math.max(input.width, input.height)}×${Math.min(input.width, input.height)}`,
      };
    }
  }

  if (options.mode === 'manual' || options.mode === 'preset') {
    return {
      kb: uniformKb,
      source: options.mode === 'preset' ? 'preset' : 'manual',
      detail: `${uniformKb} KB`,
    };
  }

  return { kb: options.fallbackKb, source: 'fallback', detail: `${options.fallbackKb} KB` };
}

/** 目标体积（KB）转字节。 */
export function kbToBytes(kb: number): number {
  return Math.max(1, Math.round(kb * 1000));
}
