# 图片处理工具 · 技术说明

> 工具箱第 4 个工具（`image-processor`），2026-11 新增。
> 上游设计：[`design.md`](./design.md) · 工具扩展机制：[README §新增一个功能](../README.md)

---

## 1. 定位与边界

对图片做**批量前端处理**：转格式、改尺寸、加 Logo/警示语、简易裁切、重命名、打包下载。
全程在浏览器内完成，**不上传任何文件**，状态只写 localStorage。

与已有工具的分工：

| 工具 | 职责 | 重叠部分 |
|---|---|---|
| 批量图片压缩 | 按目标体积压缩（文件名规则/分辨率表/统一 KB） | 本工具复用其 Worker 与压缩核心 |
| 图片拼接 | 多图拼成长图 | 无 |
| **图片处理**（本文） | 多步组合：格式×尺寸×变换×水印×裁切×重命名 | — |

**不做**：目录回写（backlog）、fabric.js 高级文本排版、多水印图层管理。

---

## 2. 文件清单

```
src/tools/image-processor/
├── manifest.ts            16   工具声明（自动注册，order=30 → 侧栏第三位）
├── ImageProcessorPage.tsx 1494 三列主页面 + 批处理编排 + 命令栏
├── WatermarkDialog.tsx    830  水印画布编辑器（手势交互）
└── preferences.ts         145  toolbox.processor.options 持久化

src/core/image/                      新增纯逻辑（无 React 依赖，可单测可移植）
├── renameTemplate.ts      107  重命名模板引擎 + 自然排序编号
├── geometry.ts            143  修剪 / 缩放 / 旋转翻转几何
└── watermark.ts           388  水印渲染 + 坐标映射 + 包围框命中

tests/
├── renameTemplate.test.ts
├── geometry.test.ts
└── watermark-geometry.test.ts
```

样式追加在 `src/styles/components.css`（`.ip-*` 命名空间，全部走 Fluent CSS 变量）。

---

## 3. 页面结构

### 3.1 三列布局

```
┌──────────────┬─────────────────────────┬──────────────────────┐
│ 配置开关栏    │ 设置区（按开关渲染）      │ 图片列表              │
│ 198px        │ flex:1                  │ flex:1.06            │
└──────────────┴─────────────────────────┴──────────────────────┘
```

三列均置于工具页根容器 `.ip-grid`，整卡高度撑满 `tb-content__inner`。

### 3.2 配置开关栏

六个模块开关 + 自动下载开关。开关控制第 2 列**对应分区是否渲染**：

| 开关 | 第 2 列分区 |
|---|---|
| 格式 | 格式下拉 + 固定文件大小开关 + 品质滑块/KB 输入框 |
| 尺寸 | 宽/高/百分比 + 快速设置 chips + 锁定比例开关 |
| 变换 | 旋转 + 翻转下拉 |
| 加Logo | 添加图片 / 添加文字 + 已添加水印 chips |
| 修剪 | 等比裁切开关键（独立行）+ 四向 px 输入 |
| 重命名 | 匹配 + 命名文本 + 插入码 + 预览 |
| 自动下载 | —（仅控制处理后是否自动打包 ZIP） |

关闭全部时显示提示：“左侧配置开关全部关闭 — 打开开关以显示对应设置。”

### 3.3 图片列表（第 3 列）

- **空态**：`DropZone` 虚线卡（拖放提示 + 选择图片/文件夹）
- **有文件**：队列表
  - 缩略图、文件名、`原始尺寸 → 输出尺寸`、`原体积 → 输出体积`、节省百分比、状态徽标
  - 行操作：下载 / 移除
  - 点击行 → 对比灯箱（处理前后双图）
- 顶部工具条：`N 张图片`、汇总体积变化、`下载 zip`

---

## 4. 处理管线

```
File
 │
 ├─ decodeToBitmap(file)          createImageBitmap({ imageOrientation: 'from-image' })
 │                                  → EXIF 方向已修正
 ├─ 尺寸  resolveResize()          等比 / 精确 / 百分比（核心：lockAspect）
 ├─ 变换  transformCanvas()        旋转 0/90/180/270 + 水平/垂直翻转
 ├─ 修剪  resolveTrimEdges()       四向像素 或 等比百分比（最小保留 16px）
 ├─ 水印  drawWatermarks()         文字/图片 × 正常/重复/比例
 ├─ 编码
 │    ├─ 品质模式：canvas.toBlob(mime, quality)
 │    └─ 固定大小：Worker 池 → targetBytes 二分搜索
 └─ 命名  applyRenameTemplate()    正则匹配 + 插入码 + 排序编号
```

### 4.1 尺寸计算（`core/image/geometry.ts`）

```ts
resolveResize(srcW, srcH, { width, height, percent }, { lockAspect })
```

| 输入 | lockAspect（默认 true） | lockAspect: false |
|---|---|---|
| 只填宽 / 只填高 | 等比缩放 | 等比缩放（无差别） |
| 宽高都填 | **contain 适配**：`scale = min(W/srcW, H/srcH)`，不拉伸变形 | 精确尺寸（允许拉伸） |
| 只填百分比 | 等比缩放 | 同左 |
| 都为空或 100% | 不缩放（返回 null） | 同左 |

**为什么需要 lockAspect**：批量处理不同比例的图片时，若强制拉伸到同一宽高，会让 3:1 横幅和 1:1 方图都变成同一个尺寸而严重变形。默认开启 contain 后，每张图按自身比例缩放到「能装进目标框」的最大尺寸，宽高比保持不变。

快速设置 chips（1140×640 / 1280×720 / 640×1140 / 720×1280）写入 `width` + `height`，配合 lockAspect 即为「塞进该尺寸的框内」。

### 4.2 编码策略

| 模式 | 触发 | 实现 |
|---|---|---|
| 品质 | 「固定文件大小」关 | 主线程 `canvas.toBlob(mime, quality/100)` |
| 固定大小 | 「固定文件大小」开 | 输入 KB → `kbToBytes` → `CompressWorkerPool` |

Worker 池复用 `src/workers/compress.worker.ts`（OffscreenCanvas）：
- JPG/WebP：`guessInitialQuality` 猜初值 → `searchLargestUnderTarget`（10 次迭代，±5% 容差）
- PNG：`searchPngScale`（缩放二分）
- 池大小 `min(4, max(2, hardwareConcurrency))`

产物比原图更大时保留原图（`chooseSmaller`），状态标为「保留原图」。

### 4.3 重命名（`core/image/renameTemplate.ts`）

对齐 Figma **Rename Layers** 交互模型：

```
built-in Match（正则，支持 $1/$& 反向引用；空 = 整名替换）
       ↓
Rename to（可插入码）
       ↓
编号（先按文件名自然排序）
```

**插入码**：

| 码 | 含义 | 计算 |
|---|---|---|
| `{name}` | 当前文件名 | — |
| `{n}` | 顺序编号 | `startNumber + sortedIndex` |
| `{N}` | 倒序编号 | `startNumber + total - sortedIndex` |

**排序**：`sortNamesByName` 用 `localeCompare(..., { numeric: true })`，保证 `img2` 排在 `img10` 之前（自然排序，非字典序）。编号在排序后的位置上计算，与导入顺序无关。

**倒序首值 = 起始序号 + 图片数量**。例：起始 1、3 张 → 4 / 3 / 2。

**文件名清洗**：`stemName()` 先剥扩展名（避免 `a.png` → `a.png.jpg`），再 `stripSizeParam()` 去掉 `-300KB` / `_0.5MB` 这类体积后缀。

### 4.4 水印（`core/image/watermark.ts`）

**坐标模型**：归一化自由坐标 `x`/`y`（0~1，相对画布左上角），**优先于** `position` 九宫格枚举。

```ts
positionToNormalized(position)        // 九宫格 → 坐标（内边距 5%）
normalizedToPosition(x, y)            // 坐标 → 最近九宫格（保存时写回，供降级）
clampOriginNormalized(...)            // 收敛到「不超出画布」
snapOriginForPosition(...)            // 按边/中心对齐吸附
```

**关键约束**：渲染器与编辑器包围框**必须共用同一套收敛函数**，否则文字被夹在画布内而手柄画到画布外（曾出现「控件与文字脱离」的缺陷）。

**三种模式**：

| 模式 | 行为 | 画布手势 |
|---|---|---|
| 正常 normal | 单点定位 | ✅ 拖拽 / 缩放 / 旋转 |
| 重复 repeat | 全图平铺，可调间距 | ❌ 禁用（提示切回正常模式） |
| 比例 ratio | 宽度占画布宽度百分比 | ❌ 禁用 |

**画布手势**（正常模式）：

| 手势 | 行为 |
|---|---|
| 拖拽水印内部 | 移动（坐标收敛进画布） |
| 拖四角手柄 | 等比缩放（默认）；按住 Alt 以中心为基准 |
| 拖四边中点 | 单轴缩放（只改宽或只改高） |
| 顶部圆形手柄 | 旋转；按住 Shift 吸附 15° |
| 方向键 | 微调 1px；Shift + 方向键 10px |

**包围框几何**（`handlePositions` / `hitHandle` / `hitRect` / `resizeRect`）为纯函数，已单测覆盖（18 条）。

---

## 5. 交互设计

### 5.1 导入

| 方式 | 实现 |
|---|---|
| 拖放（页面任意位置） | 窗口级 `dragenter/dragover/drop` |
| 拖入文件夹 | `webkitGetAsEntry()` 递归展开目录树（`dataTransfer.files` 中目录是空壳 File，不含子文件） |
| Ctrl+V 粘贴 | `clipboardData.files` |
| 选择图片 / 文件夹 | `<input type=file>` / `webkitdirectory` |

**拖入反馈**限制在图片列表列内（非全屏）：空态单区提示；有文件时上 1/3 = 追加、下 2/3 = 替换整批。

### 5.2 处理触发

- **导入即处理**
- **配置即所得**：任一配置变更 → 500ms 防抖 → 自动重转（不重复触发自动下载）
- **追加语义**：新文件并入当前批次，整批重处理

### 5.3 持久化

`localStorage['toolbox.processor.options']`，结构见 `preferences.ts`：
`modules / format / quality / fixedSize / targetKb / resize / rotate / flip / trim / rename / watermarks / autoDownload`

水印中的图片以 `dataUrl` 存储；解码后的位图不持久化。旧配置若无 `x/y`，读取时按 `position` 枚举映射，**视觉与旧行为一致**。

---

## 6. 测试

```bash
pnpm test        # 130 条，其中本工具 46 条
pnpm build       # tsc -b && vite build，零警告
```

| 文件 | 覆盖 |
|---|---|
| `renameTemplate.test.ts` | 自然排序、编号计算、正则匹配、插入码、非法正则降级 |
| `geometry.test.ts` | 裁剪边收敛、旋转尺寸、缩放（含 lockAspect 五种组合） |
| `watermark-geometry.test.ts` | 坐标双向映射、9 手柄位置、命中检测、缩放（等比/单轴/中心基准/负尺寸防护） |

**纯逻辑全在 `core/`，不含 DOM 依赖**，因此可在 Node 环境用 Vitest 直接断言。

---

## 7. 已知限制

| 项 | 说明 |
|---|---|
| 输入格式 | 限浏览器可解码格式（GIF 取首帧），不支持 PSD/HEIC |
| 输出格式 | JPG / PNG / WebP |
| 目录回写 | 未实现（backlog） |
| 多水印选中 | 编辑器内只操作当前水印，其余以 50% 透明度作参考、不可点选 |
| 重复/比例模式 | 不支持自由定位 |
| 剪贴板桥 | 未接入（复用仓库桥客户端的工作留作后续） |

---

## 8. 关键实现教训

记录在此避免重复踩坑：

1. **列表 key 不能只用可能重复的字段** — 空态三行 key 都是「示例图片」，队列变化后旧节点残留。改用复合键 `ren-${from}-${to}`。
2. **可持久化的 UI 状态不要配 toggle 语义** — 已展开的面板被点击即关闭会让用户困惑。应改为单向语义（点文字=打开+滚动定位，点开关=开/关）。
3. **Fluent 组件有内置最小宽度** — `Input` 默认 `min-width:172px`，窄列中会撑破容器并让单位标签溢出。需显式 `min-width:0`。
4. **Fluent 组件高度不一致** — `Switch` 36px vs `Select/Slider` 32px，`align-items:flex-end` 会导致标签错位。用 `flex-start` + 统一 `min-height`。
5. **编辑器与渲染器必须共用同一套坐标收敛** — 否则文字与手柄脱离。
6. **测试前清 localStorage** — 持久化配置会改变分支行为，导致误判功能失效。
