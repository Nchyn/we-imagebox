import { PaintBrushRegular } from '@fluentui/react-icons';
import type { ToolMeta } from '../types';

export default {
  id: 'image-editor',
  title: '在线 PS',
  shortTitle: '在线 PS',
  subtitle: '稿定在线 PS（Photopea 内核）本地镜像，支持图层、蒙版、滤镜与 PSD 编辑',
  icon: PaintBrushRegular,
  group: 'image',
  immersive: true,
  order: 40,
  load: () => import('./ImageEditorPage'),
} satisfies ToolMeta;
