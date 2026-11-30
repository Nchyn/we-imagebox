import { ImageEditRegular } from '@fluentui/react-icons';
import type { ToolMeta } from '../types';

export default {
  id: 'image-processor',
  title: '图片处理',
  shortTitle: '图片处理',
  subtitle: '对图片进行简易处理：转格式，改尺寸、加logo、简易裁切、重命名、打包自动下载',
  icon: ImageEditRegular,
  group: 'image',
  order: 30,
  capabilities: {
    acceptsDrop: ['image/*'],
  },
  load: () => import('./ImageProcessorPage'),
} satisfies ToolMeta;
