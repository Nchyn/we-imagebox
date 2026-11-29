import { DocumentTableRegular } from '@fluentui/react-icons';
import type { ToolMeta } from '../types';

export default {
  id: 'material-cards',
  title: '素材信息卡片',
  shortTitle: '数据卡片',
  subtitle: '把投放报表变成可视卡片，自动识别编码、表头与列含义',
  icon: DocumentTableRegular,
  group: 'data',
  order: 10,
  load: () => import('./MaterialCardsPage'),
} satisfies ToolMeta;
