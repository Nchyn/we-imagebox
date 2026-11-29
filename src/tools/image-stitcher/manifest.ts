import { ImageStackRegular } from '@fluentui/react-icons';
import type { ToolMeta } from '../types';

export default {
  id: 'image-stitcher',
  title: '图片拼接',
  shortTitle: '图片拼接',
  subtitle: '把多张图片拼成一张长图，按高度自动分组换行',
  icon: ImageStackRegular,
  group: 'image',
  order: 20,
  load: () => import('./ImageStitcherPage'),
} satisfies ToolMeta;
