import { ImageSparkleRegular } from '@fluentui/react-icons';
import type { ToolMeta } from '../types';

export default {
  id: 'ai-workbench',
  title: 'AI 生图工作台',
  shortTitle: 'AI 生图',
  subtitle: '蚂蚁财富素材 AI 生图工具（外部站点）',
  icon: ImageSparkleRegular,
  group: 'generate',
  immersive: true,
  order: 10,
  load: () => import('./AiWorkbenchPage'),
} satisfies ToolMeta;
