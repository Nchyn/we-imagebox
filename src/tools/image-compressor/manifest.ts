import { ImageMultipleRegular } from '@fluentui/react-icons';
import type { ToolMeta } from '../types';

export default {
  id: 'image-compressor',
  title: '批量图片压缩',
  shortTitle: '图片压缩',
  subtitle: '按目标体积批量压缩，可回写源目录、打包 ZIP 或复制到剪贴板',
  icon: ImageMultipleRegular,
  group: 'image',
  order: 10,
  load: () => import('./ImageCompressorPage'),
} satisfies ToolMeta;
