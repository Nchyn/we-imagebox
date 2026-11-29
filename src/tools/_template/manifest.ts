import { PuzzlePieceRegular } from '@fluentui/react-icons';
import type { ToolMeta } from '../types';

/**
 * 新增功能的模板。复制整个 _template 目录并重命名为 <your-tool-id>，
 * 修改下面字段并实现 Page 即可；外壳、路由与导航会自动发现。
 * 以 _ 开头的目录不会被注册。
 */
export default {
  id: 'template',
  title: '新功能',
  subtitle: '一句话说明这个功能做什么',
  icon: PuzzlePieceRegular,
  group: 'utility',
  order: 900,
  load: () => import('./TemplatePage'),
} satisfies ToolMeta;
