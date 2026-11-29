import {
  createDarkTheme,
  createLightTheme,
  type BrandVariants,
  type Theme,
} from '@fluentui/react-components';

/**
 * 品牌色阶：以 Fluent 默认蓝 (#0F6CBD) 为基准生成。
 * 仅替换 brand 系列令牌，其余沿用 Fluent 官方中性色阶，保证高对比度与深色模式一致性。
 */
export const brandRamp: BrandVariants = {
  10: '#020305',
  20: '#091723',
  30: '#0f2738',
  40: '#13364c',
  50: '#164661',
  60: '#185676',
  70: '#19668b',
  80: '#1a76a0',
  90: '#1985b5',
  100: '#1694c9',
  110: '#0fa3dc',
  120: '#0b9ede',
  130: '#0f8fd0',
  140: '#127fc0',
  150: '#146fae',
  160: '#155f9b',
};

/**
 * 全局去圆角：所有 Fluent 圆角令牌归零。
 * 仅保留 borderRadiusCircular（圆形，用于状态点等），它不是「圆角」而是形状本身。
 */
const flatRadius = {
  borderRadiusNone: '0',
  borderRadiusSmall: '0',
  borderRadiusMedium: '0',
  borderRadiusLarge: '0',
  borderRadiusXLarge: '0',
  borderRadius2XLarge: '0',
  borderRadius3XLarge: '0',
  borderRadius4XLarge: '0',
  borderRadius5XLarge: '0',
  borderRadius6XLarge: '0',
} as const;

const shared = {
  fontFamilyBase:
    "'Segoe UI Variable Text', 'Segoe UI', 'Microsoft YaHei UI', 'PingFang SC', system-ui, sans-serif",
  fontFamilyMonospace: "'Cascadia Code', Consolas, 'Courier New', monospace",
  ...flatRadius,
} as const;

export const lightTheme: Theme = {
  ...createLightTheme(brandRamp),
  ...shared,
};

export const darkTheme: Theme = {
  ...createDarkTheme(brandRamp),
  ...shared,
};

darkTheme.colorBrandForeground1 = brandRamp[110];
darkTheme.colorBrandForeground2 = brandRamp[120];
