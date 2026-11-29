# Nchyn Toolbox 设计文档

**版本** v1.0 · **状态** 已定稿 · **目标形态** 纯前端 SPA · **首期范围** 批量图片压缩 / 图片拼接 / 素材信息卡片

---

## 1. 背景与目标

现状是 5 个彼此独立的静态页面（压缩器 v5.6.6、拼接 pixmix、素材卡片 order、充值 offseter、转账 transfer），每个页面自带一套主题切换、自己的布局，以及重复的裁剪 / 解析代码。压缩器还需要一个外部 Rust 剪贴板桥（`127.0.0.1:48731–48735`）。

本次目标：

1. 合并为**单一 SPA**，三个工具共享一套应用外壳。
2. 视觉与交互**从零按 Fluent Design（Fluent 2）重做**，不复用任何旧页面样式。
3. 导航采用**左侧可折叠边栏**，支持展开 248px / 收起 52px / 窄屏左抽屉三种形态。
4. 建立**功能注册机制**：新增工具 = 新增一个目录 + 一个 manifest 文件，外壳零改动。
5. 压缩、CSV 解析、拼接排版三类核心算法**抽离为与框架无关的 core 模块**并保留行为一致性。

非目标：不做后端、不上传任何素材、不改动 Rust 客户端、本期不含充值 / 转账生成器、不做账号体系与遥测（旧版的 GA / 百度统计不迁移）。

---

## 2. 设计原则（Fluent 落地）

| 原则 | 具体做法 |
|---|---|
| 材质分层 | 壁纸渐变 + 半透明层 + `backdrop-filter: blur()` 近似 Mica / Acrylic；不支持的浏览器回退为实色表面 |
| 内容优先 | 外壳只有导航、命令栏、内容区；工具页最多两栏（主区 + 设置面板） |
| 层级可预测 | 表面层级固定为 L0 壁纸 / L1 内容表面 / L2 卡片 / L3 浮层（对话框、菜单）；阴影只用于 L3 |
| 动效克制 | 只用于状态变化：导航 200ms、悬停 150ms、浮层进出 250ms；`prefers-reduced-motion` 下全部归零 |
| 无障碍 | 全键盘可达、焦点环 2px accent、对比度 ≥ 4.5:1、`forced-colors` 强制对比适配 |
| 本地优先 | 所有处理在浏览器内完成，状态只写 localStorage，无网络请求（本地服务探测除外） |

---

## 3. 视觉规范（Design Tokens）

以 Fluent UI v9 主题令牌为基准，实现统一走 Fluent 的 CSS 变量（`--colorNeutralBackground1` 等），禁止硬编码色值。

**色彩（浅色 / 深色）**

| 令牌 | Light | Dark | 用途 |
|---|---|---|---|
| `--bg-layer` | `rgba(255,255,255,.72)` | `rgba(41,41,41,.72)` | 内容表面（叠加模糊） |
| `--bg-card` | `#FFFFFF` | `#292929` | 卡片、面板 |
| `--bg-subtle` | `#F5F5F5` | `#1F1F1F` | 表头、代码块、输入底 |
| `--bg-hover` | `#F0F0F0` | `#333333` | 悬停态 |
| `--fg-1 / 2 / 3` | `#242424 / #424242 / #616161` | `#FFFFFF / #D6D6D6 / #ADADAD` | 主 / 次 / 三级文本 |
| `--stroke-1` | `#D1D1D1` | `#525252` | 描边、分割线 |
| `--brand` | `#0F6CBD` | `#479EF5` | 主按钮、选中指示、焦点 |
| `--brand-selected` | `#E5F1FB` | `#082338` | 导航选中底 |
| `--success / warning / danger` | `#107C10 / #835C00 / #C50F1F` | 同色相提亮 | 状态徽标 |

**圆角**：控件 4px，卡片 8px，对话框 12px，胶囊 / 徽标 `999px`。
**间距**：2 / 4 / 6 / 8 / 12 / 16 / 20 / 24 / 32；主区栅格 24px，卡片内边距 16px。
**字体**：`Segoe UI Variable Text → Microsoft YaHei UI → PingFang SC → system-ui`；等宽 `Cascadia Code / Consolas`。不加载网络字体。
**字号阶梯**：12/16 说明、14/20 正文（默认）、16/22 小标题、20/26 区块标题、24/32 页面标题、28/36 空态标题。
**阴影**：L2 `0 1px 2px rgba(0,0,0,.14), 0 0 2px rgba(0,0,0,.12)`；L3 `0 8px 16px rgba(0,0,0,.14), 0 0 2px rgba(0,0,0,.12)`。
**焦点**：`:focus-visible` → `outline: 2px solid var(--brand); outline-offset: 1px;`，禁止 `outline: none`。
**材质回退**：`@supports (backdrop-filter: blur(1px))` 不成立时表面用不透明 `--bg-card`；`prefers-reduced-transparency` 同样回退。

---

## 4. 应用外壳与左侧边栏

### 4.1 整体布局

```
┌───────────────────┬──────────────────────────────────────────────────────────┐
│  ▣ 工具箱      ‹  │  批量图片压缩                    [添加图片] [+文件夹] ⋯   │
│  ─────────────    │  按目标体积批量压缩，可回写源目录、打包 ZIP 或复制到剪贴板 │
│  图像             │ ┌──────────────────────────────────────────────────────┐ │
│   ▣ 批量图片压缩  │ │                                                      │ │
│   ◫ 图片拼接      │ │              内容区（独立滚动，最大宽 1440）          │ │
│                   │ │                                                      │ │
│  数据             │ │                                                      │ │
│   ▤ 素材信息卡片  │ │                                                      │ │
│                   │ └──────────────────────────────────────────────────────┘ │
│  ─────────────    │                                                          │
│  本地服务 ●       │                                                          │
│  设置   关于      │  就绪 · 12 张图片                          ● 本地服务  ◐  │
└───────────────────┴──────────────────────────────────────────────────────────┘
   左侧边栏（248 / 52）              内容列 1fr：命令栏 + 内容 + 状态栏
```

外壳栅格为 `var(--rail-w) 1fr`，过渡作用于 `grid-template-columns`（200ms），内容区不会被横向推挤产生跳动。

### 4.2 左侧边栏规格

| 项 | 规格 |
|---|---|
| 展开（默认） | 248px：品牌区（应用图标 + 名称 + 右侧 `‹` 收起按钮）+ 分组导航。底部不放置任何常驻项——本地服务状态、主题、设置统一由右下状态栏承载，避免与状态栏重复 |
| 收起 | 52px：`›` 展开按钮 + 仅图标列，悬停出 Tooltip，选中项保留 accent 指示条 |
| 窄屏浮层 | 视口 <760px 时收起为抽屉，从**左侧**滑入 288px + 遮罩 + 焦点陷阱，`Esc` 关闭，命令栏最左侧出现汉堡按钮 |
| 分组 | `图像`（批量图片压缩、图片拼接）/ `数据`（素材信息卡片）；后续 `文本`、`实用工具` |
| 选中态 | 项目**左内缘** 3×16px 圆角 accent 指示条 + `--brand-selected` 底 + 600 字重，`aria-current="page"` |
| 交互 | 折叠状态持久化 `toolbox.ui.railCollapsed`；`Ctrl+B` 切换；`Alt+1/2/3` 切换工具 |

### 4.3 命令栏、状态栏、浮层

- **命令栏**（由 `ToolScaffold` 统一渲染，保证各工具一致）：左为工具标题（`--fontSizeBase500`，20px）+ 一句话说明，右为动作区；主按钮 1 个（accent 填充），次按钮 ≤2 个，其余进 `⋯` 溢出菜单。工具通过 props 声明自己的 actions，外壳不感知具体工具。
- **状态栏**（内容区底部 28px）：左侧为工具上下文状态（如「处理中 3/12」「UTF-8 · 制表符 · 128 行」「输出 2400×3600」），右侧固定显示本地服务状态、主题菜单、设置入口。
- **主题**：首次访问不写入任何存储，跟随系统 `prefers-color-scheme` 实时变化；用户从状态栏的主题菜单中显式选择「浅色 / 深色 / 跟随系统」后写入 `toolbox.ui.theme`，此后永久以该选择为准（选「跟随系统」则回到系统联动）。
- **设置归属**：与具体功能相关的默认值（回退体积、JPEG 质量上限、拼接最大边长等）不放在全局设置里，而是作为**该功能页右侧设置面板**的一部分；全局设置对话框只保留跨功能的通用项（外观、本地服务、关于）。
- **通知**：Fluent Toaster，右下角堆叠，4s 自动消失；错误类不自动消失。
- **设置对话框**（模态，四个页签）：外观（跟随系统 / 浅色 / 深色）、处理默认值、本地服务（端口扫描与手动地址）、关于（版本、开源许可、行为说明）。
- **快捷键**：`Ctrl+B` 折叠左栏 · `Alt+1/2/3` 切换功能 · `Esc` 关闭浮层 / 取消预览 · `Ctrl+O` 当前工具添加文件（由工具注册）。首期不做命令面板，但保留 `capabilities.paletteCommands` 字段。

---

## 5. 通用组件规范

| 组件 | 规范要点 |
|---|---|
| `ToolScaffold` | 标题 / 说明 / 动作区 / 主区 / 设置面板插槽 / 状态栏文案，所有工具页的唯一入口 |
| `SettingsPanel` | 右侧 300px 设置卡；分组用 `SettingsCard`（标题 + 描述 + 控件右对齐）；窄屏自动落到主区下方 |
| `DropZone` | 空态为大号虚线卡（图标 + 主文案 + 支持格式 + 次操作）；有内容后收缩为 56px 拖放条 |
| `SettingsCard` | 标题 14/600 + 描述 12/二级色 + 右侧控件；整行可点击时增加 hover 底 |
| `StatusBadge` | 胶囊：成功 / 跳过 / 失败 / 进行中，色底 + 深色文字，不用 emoji |
| `MetricTile` | KPI 数字 20/600 + 标签 12/二级色，横向排列，分隔线 1px |
| `TaskProgress` | 总进度条（determinate）+ 分项计数；单任务用行内 16px 环形指示 |
| `PreviewDialog` | 大图预览，支持前后对比（压缩器）/ 大图查看（拼接、卡片） |
| `EmptyState` | 图标 + 28px 标题 + 说明 + 1 个主操作 + 可选「载入示例」 |
| `FileChip` | 文件名 + 大小 + 移除按钮，超长中间省略 |
| `ConfirmDialog` | 破坏性操作（清空、覆盖源文件）统一使用，主按钮默认为安全项 |

---

## 6. 功能设计

### 6.1 批量图片压缩器（`image-compressor`）

**输入**：拖放（页面级）、文件选择、文件夹选择（`showDirectoryPicker`，仅 Chromium）、剪贴板粘贴。空态显示大号 DropZone，含「选择文件夹并压缩」。

**目标体积三种方式**（单选组，互斥）：
1. 文件名优先：从文件名推断（`预览`→20MB、`落地页`→2MB、`-300KB` / `-0.5MB` 参数 → 对应值），无匹配时走分辨率表，再回退默认 KB。
2. 手动：全局统一 KB。
3. 预设：300KB / 500KB / 1MB / 自定义，作为 ChoiceChip 显示。

**侧栏分区（4 个）**：
1. **目标体积**——标题行右侧放「文件名优先 / 手动控制」分段控件（选中项带 3px 品牌色下划线，与按钮等宽）；下方为「分辨率自动匹配」开关与「未识别到则压缩至 N KB」输入。
2. **快速手动控制**——300KB / 500KB / 1MB / 2MB 四个等宽预设，点击即切到手动模式。
3. **处理选项**——PNG 转 JPG、>40MB 尺寸减半、清除文件名参数、JPEG 质量上限。
4. **分辨率预设表**——14 条对照，按**宽度升序**（同宽按高度）排列，斑马纹为「奇数行有底、偶数行透明」。

**队列表列**：缩略图 + 文件名 · 分辨率 · 原大小 · 目标 · 压缩后 · 节省 % · 状态。支持按列排序、按状态筛选、按文件名搜索、多选批量重试 / 移除。行点击打开对比预览对话框（左右分屏 + 尺寸 / 体积对比 + 「仍使用原图」）。

**执行**：并发数 = `min(4, hardwareConcurrency)` 的 Worker 池，每个 Worker 用 `OffscreenCanvas` 做质量 / 缩放二分搜索；主线程只负责调度与渲染。总进度条按已完成数量推进；可「取消」。

**输出**：
- 写入源文件夹（Chromium，需用户授权；写前确认，覆盖策略 = 同名替换）。
- 导出 ZIP（JSZip，文件名 `compressed_YYYY-MM-DD_HH-MM-SS.zip`）。
- 复制到剪贴板（仅当本地服务已连接，见 §9；生成 ZIP 后交给桥接服务）。

**错误**：授权被拒 → 引导浮层；文件被占用 / 写入失败 → 该行标失败并允许重试；压缩后体积反而变大 → 保留原图并标注「已保留原图」；ZIP 超过 4GB → 提示分批；浏览器不支持目录写入 → 降级为 ZIP 并在设置区显示说明条。

**行为对齐清单**（从旧实现提取，需逐条核对）：分辨率目标表 → `core/image/resolutionTargets.ts`；文件名规则顺序 → `core/image/filenameRules.ts`；JPEG/WebP 质量二分（10 次迭代、±5% 容差）；PNG 缩放二分（4 次、±8%、最小 0.1）；已小于目标则跳过；>20MB 特殊路径（q=0.9 后再减半）。

### 6.2 图片拼接工具（`image-stitcher`）

**与旧版的关键差异**：旧版所有参数写死（GAP=15、TEXT_HEIGHT=20、MARGIN=15、MAX 8000、缩放阶梯 1/0.75/0.5）。新版**默认值保持一致**，但全部暴露为可调设置，并新增：分组方式（按高度 / 单行 / 固定列数网格）、背景色、标签字号、最大边档位、JPG 质量。

**流程**：添加图片 → 读取尺寸 → 按「高度升序、文件名自然排序」预排 → 实时排版 → 预览降采样（最长边 ≤2000，300ms 防抖）→ 导出时全分辨率重绘。

**保护**：总量超 `MAX_H` 时依次尝试 75% / 50%，仍超出则提示降低最大边或减少图片；单行超 `MAX_W` 自动换行；解码失败跳过并在图序条标红；EXIF 方向按 `imageOrientation: 'from-image'` 处理；超大画布内存不足时给出明确建议。

**输出**：JPEG（质量默认 0.9），默认文件名 `<首图名>_preview.jpg`，可编辑。

**对齐清单**：排序规则（高度 → 文件名 `numeric: true`）、高度变化换行、行宽溢出换行、单元格预留 `h + 20` 标签高度、背景 / 单元格色值、缩放阶梯。

### 6.3 素材信息卡片生成器（`material-cards`）

**流程**：空态提供「拖入 CSV/TSV」「粘贴文本」「载入示例」三入口 → 自动检测编码（BOM → UTF-8 严格 → GB18030）、分隔符、表头行（前 60 行打分）→ 自动映射 6 个字段（URL / ID / 展现 / 点击 / 消费 / CTR）→ 生成 KPI 与卡片。

**交互**：列映射改为 Popover 面板（6 个下拉），修改后即时重算；排序（消费 / 展现 / 点击率）+ 方向；筛选（展现 >1000，仅在按 CTR 排序且条目 >50 时出现）；聚合 `Switch`；卡片含 16:9 媒体区（图片 / 视频悬停播放 / 多图并排 / 无 URL 占位）、类型徽标、标题 / 素材 ID、4 项指标；详情对话框含完整指标与原始行；每页 20 张触底加载。

**输出**：CSV（`素材URL,素材ID,展现,点击,消费,点击率`，带 BOM，两位小数，文件名 `cards_YYYY-MM-DD.csv`）。

**错误**：编码识别失败 → 手动编码选择；未找到表头 → 手动指定行号；媒体加载失败 → 占位图 + 可点开原链接；文件 >15MB 拒绝并提示拆分；聚合后为空 → 提示关闭筛选。

---

## 7. 扩展机制（新增功能的标准方式）

### 7.1 目录约定

```
src/tools/
  image-compressor/
    manifest.ts        ← 唯一必须文件
    ImageCompressorPage.tsx
    components/…
  image-stitcher/
  material-cards/
  _template/           ← 复制即用脚手架
```

### 7.2 Manifest 契约

```ts
export type ToolGroup = 'image' | 'data' | 'text' | 'utility';

export interface ToolMeta {
  id: string;                     // 深链接 & 存储键前缀
  title: string;
  subtitle: string;               // 命令栏一句话说明
  icon: ComponentType<{ className?: string }>;
  group: ToolGroup;
  order?: number;                 // 组内排序
  status?: 'stable' | 'beta';
  tags?: string[];                // 预留：搜索 / 命令面板
  load: () => Promise<{ default: ComponentType }>;
  capabilities?: {
    acceptsDrop?: string[];
    paletteCommands?: { id: string; title: string; key?: string }[];
    fileHandlers?: { extension: string; description: string }[];
  };
}
```

```ts
export default {
  id: 'image-compressor',
  title: '批量图片压缩',
  subtitle: '按目标体积批量压缩，可回写源目录或导出 ZIP',
  icon: ImageMultipleRegular,
  group: 'image',
  order: 10,
  load: () => import('./ImageCompressorPage'),
} satisfies ToolMeta;
```

### 7.3 自动发现与路由

```ts
const manifests = import.meta.glob<{ default: ToolMeta }>(['./*/manifest.ts', '!./_*/manifest.ts'], {
  eager: true,
});
```

- 每个工具独立 chunk（`load()` 懒加载），首屏只加载外壳。
- Hash 路由：`#/tool/image-compressor`，非法 id 回退到第一个工具；最后使用的工具写入 `toolbox.ui.lastTool`。
- 新增功能三步：复制 `_template` → 改 `manifest.ts` → 实现页面。**不需要改动外壳、路由或侧栏代码。**
- 预留演进位：`fileHandlers` 对应未来桌面壳（WinUI / Tauri）的「常驻模块 / 右键菜单」；`paletteCommands` 对应命令面板。

---

## 8. 技术架构

**选型**：React + TypeScript + Vite；UI 层用 `@fluentui/react-components` v9 + `@fluentui/react-icons`（官方 Fluent 2 实现，自带主题、令牌、高对比、无障碍基座）；状态用 `useReducer` + Context，不引入状态库；测试用 Vitest；无遥测、无网络字体。

```
src/
  main.tsx
  app/            AppShell · ThemeProvider · rail · settingsDialog · navContext · router
  components/     ToolScaffold · SettingsPanel · DropZone · StatusBadge · MetricTile · PreviewDialog …
  core/           ← 与 React 无关，可单测、可移植
    image/        decode · targetResolver · qualitySearch · pngScaleSearch · filename · workerPool · zip · folderWriter
    tabular/      encoding · delimiter · headerDetect · columnMap · aggregate · csvExport
    stitch/       sort · layout · render · constraints
    bridge/       client
    settings.ts · storage.ts · format.ts
  tools/          image-compressor / image-stitcher / material-cards / _template
  styles/         tokens.css · global.css
```

**关键约束**：`core/` 禁止 import React 或任何 UI 库；所有算法输入输出为纯数据，便于用旧实现生成 fixture 做一致性测试。

**浏览器矩阵**：Chromium / Edge 110+ 全功能；Firefox / Safari 支持 ZIP 导出与剪贴板 API，不支持目录回写与目录选择（UI 自动隐藏并说明）。

**性能预算**：首屏 JS ≤ 250KB gzip（外壳 + 首工具），单工具 chunk ≤ 120KB；图片全程在 Worker 处理；卡片页每批 20 张；拼接预览降采样；大图使用 `toBlob` 而非 `toDataURL`。

**演进路径**：core 模块零框架依赖 + 本地服务走 HTTP 契约，后续若用 WinUI 3 / Tauri 打包为桌面工具，只需替换 `AppShell`，工具页与算法层原样复用；`fileHandlers` 即未来「常驻模块」的接口位。

---

## 9. 本地剪贴板桥（可选外部组件）

- **定位**：完全可选。未检测到服务时，压缩器隐藏「复制到剪贴板」，其余功能不受影响。
- **探测**：并行请求 `127.0.0.1:48731–48735` 的 `/api/health`，要求 `service === 'local-jpeg-clipboard'` 且 `version >= 4`；成功后侧栏与状态栏显示绿点；失败静默降级（不弹错）。
- **调用**：`/api/archives`（ZIP）→ `/api/clipboard/file`（`{fileId}`）写入 `CF_HDROP`；全程只允许 loopback。
- **权限提示**：首次连接时在设置对话框说明「需在客户端中授权当前站点来源」；页面不存储任何凭据。
- **不改动**：Rust 客户端维持现状，接口契约不变。

---

## 10. 无障碍 / 国际化 / 持久化

- 全组件键盘可达；对话框焦点陷阱 + `Esc` 关闭 + 返回触发元素；表格用 `role="grid"` 语义；图片有 `alt`。
- 通知 `aria-live="polite"`；进度条 `aria-valuenow`；图标按钮必须有 `aria-label`。
- 中文为默认语言，文案集中到 `i18n/zh-CN.ts`，结构预留 `en-US`。
- localStorage 键统一前缀：`toolbox.ui.railCollapsed`、`toolbox.ui.theme`、`toolbox.ui.lastTool`、`toolbox.comp.<…>`、`toolbox.stitch.<…>`、`toolbox.cards.aggregate`。所有读写包 `try/catch`。

---

## 11. 交付里程碑

| 阶段 | 内容 | 验收 |
|---|---|---|
| M0 | 本设计文档定稿 | 已确认 |
| M1 | 脚手架、令牌、主题（三态）、AppShell、左栏三形态、设置对话框、registry + `_template` + 占位页 | 侧栏展开 / 收起 / 键盘 / 持久化正常；新增 manifest 后自动出现在导航 |
| M2 | core 移植（image / tabular / stitch / bridge）+ 单测 | 单测覆盖目标解析、质量搜索、表头识别、聚合、排版尺寸 |
| M3 | 压缩器页面 | 混合样本结果与旧版一致（±5% 容差，跳过 / 失败判定一致）；可取消、可重试 |
| M4 | 拼接页面 | 默认参数下输出尺寸与排序和旧版一致；参数调整即时反映；超限降级正确 |
| M5 | 卡片页面 | UTF-8 与 GBK 样本解析一致；导出 CSV 一致；分页 / 弹窗 / 排序正确 |
| M6 | 打磨：空态、错误态、高对比、reduced-motion、README | 键盘走完全流程；`npm run build` 无警告；可访问性达标 |

**风险**：① Fluent UI v9 体积偏大 → 按需引入 + 工具分块；② 旧版隐藏常量未完全提取 → 以 fixture 逐项比对；③ 大画布拼接内存 → 限制档位 + 明确提示；④ `backdrop-filter` 性能 → 仅外壳层使用，内容卡不叠模糊。
