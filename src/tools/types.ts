import type { ComponentType } from 'react';

export type ToolGroup = 'image' | 'data' | 'generate' | 'text' | 'utility';

export const GROUP_LABELS: Record<ToolGroup, string> = {
  image: '图像',
  data: '数据',
  generate: '生成',
  text: '文本',
  utility: '实用工具',
};

export const GROUP_ORDER: ToolGroup[] = ['image', 'data', 'generate', 'text', 'utility'];

export interface PaletteCommand {
  id: string;
  title: string;
  /** 展示用快捷键，例如 "Ctrl+O" */
  key?: string;
}

export interface FileHandler {
  extension: string;
  description: string;
}

export interface ToolCapabilities {
  /** 接受拖放的 MIME / 扩展名，例如 ['image/*', '.csv'] */
  acceptsDrop?: string[];
  /** 预留：命令面板条目 */
  paletteCommands?: PaletteCommand[];
  /** 预留：桌面壳的常驻文件关联 */
  fileHandlers?: FileHandler[];
}

/**
 * 一个工具的唯一声明。新增功能只需在 src/tools/<id>/manifest.ts 导出此结构，
 * 外壳、路由与导航会自动发现，无需改动任何外壳代码。
 */
export interface ToolMeta {
  id: string;
  title: string;
  /** 浏览器标题里用的短名，例如「图片压缩」；缺省回落到 title */
  shortTitle?: string;
  subtitle: string;
  icon: ComponentType;
  group: ToolGroup;
  /** 组内排序，缺省按 title 排序 */
  order?: number;
  status?: 'stable' | 'beta';
  tags?: string[];
  load: () => Promise<{ default: ComponentType<ToolPageProps> }>;
  capabilities?: ToolCapabilities;
  /**
   * 沉浸模式：隐藏外壳的命令栏与状态栏，让工具内容占满整个主区。
   * 适用于自带完整 UI 的工具（如在线 PS），左栏导航仍然保留。
   */
  immersive?: boolean;
}

/** 外壳传给工具页面的上下文。 */
export interface ToolPageProps {
  /** 更新状态栏左侧文案 */
  setStatus: (status: string) => void;
  /** 让当前工具注册命令栏动作与全局快捷键 */
  registerCommands: (commands: ToolCommand[]) => void;
  onNotify: (message: string, intent?: 'success' | 'error' | 'warning' | 'info') => void;
  /**
   * 临时覆盖主题（不写入用户设置）。传 null 取消覆盖、回到用户设定。
   * 工具卸载时会自动取消，无需手动清理。
   */
  overrideTheme?: (value: 'light' | 'dark' | null) => void;
  /**
   * 临时覆盖侧栏折叠状态（不写入用户设置）。传 null 取消覆盖。
   * 工具卸载时会自动取消，无需手动清理。
   */
  overrideRail?: (collapsed: boolean | null) => void;
}

export interface ToolCommand {
  id: string;
  label: string;
  icon?: ComponentType;
  /** 主按钮样式，每个工具最多一个 */
  appearance?: 'primary' | 'secondary';
  shortcut?: string;
  disabled?: boolean;
  /** 归入 ⋯ 溢出菜单 */
  overflow?: boolean;
  onClick: () => void;
}
