import { SlideGridRegular } from '@fluentui/react-icons';
import type { ToolMeta } from '../types';

export default {
  id: 'logo-workbench',
  title: '徽矩工场',
  shortTitle: '徽矩工场',
  subtitle: '批量图片工作台：批量加 Logo、改尺寸、压缩、重命名与导出',
  icon: SlideGridRegular,
  group: 'image',
  immersive: true,
  order: 40,
  load: () => import('./LogoWorkbenchPage'),
} satisfies ToolMeta;
