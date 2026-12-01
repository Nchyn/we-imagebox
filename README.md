# Nchyn Toolbox

图像与数据工具箱。四个工具共用一套 Fluent Design 外壳。

![四个工具：批量图片压缩 / 图片拼接 / 图片处理 / 素材信息卡片](docs/preview.png)

## 功能

| 工具 | 能力 |
|---|---|
| **批量图片压缩** | 拖放 / 文件夹 / 粘贴导入；按文件名规则（`预览`、`落地页`、`-300KB`）或 14 条分辨率对照表自动定目标体积；Worker 池 + OffscreenCanvas 做质量/缩放二分搜索；拖入文件夹时可选「覆盖原文件夹 / 压缩后放入剪贴板 / 下载 ZIP」；单张或整批一键进系统文件剪贴板 |
| **图片拼接** | 按图片高度自动分组换行拼成一张长图；间距 / 外边距 / 标签 / 背景（深色 / 浅色 / 自动）可调；预览即产出，PNG 超过 20MB 时等比收缩；点击预览开 1:1 查看器；导出 JPEG |
| **图片处理** | 多步组合批处理：转格式（JPEG / PNG / WebP）、改尺寸（宽高 / 百分比 / 快速预设 / 锁比例）、旋转翻转、加 Logo 与文字水印、四向裁切、重命名（匹配替换 + 拼接编号）；改配置 500ms 防抖自动重转；结果可单条删除、灯箱对比原图、打包下载 ZIP |
| **素材信息卡片** | 表格导入（CSV / TSV / XLSX 多工作表），自动识别 UTF-8 / GB18030 编码、分隔符与表头行；六列自动映射；按素材 URL 聚合、排序、筛选；卡片网格（每行 5 列）+ 详情弹窗；视频悬停静音播放、弹窗自动循环播放 |

## 快速开始

```bash
corepack pnpm install      # 需要 Node 20+
corepack pnpm dev          # http://localhost:5180
corepack pnpm build        # 产物在 dist/（多文件，静态托管用）
corepack pnpm build:single # 产物在 dist-single/（单文件，嵌入 EXE 用）
corepack pnpm test         # 78 个单元测试
```

`base` 设为相对路径，`dist/` 可直接托管在任意静态服务器或子目录。

> 网络说明：仓库内 `.npmrc` 预置了 `127.0.0.1:7897` 代理与官方 registry。若你的代理端口不同，请修改或删除该文件。

## 界面结构

```
┌───────────────────┬──────────────────────────────────────────┐
│  工具箱        ‹  │  工具标题                  [动作] [⋯]     │
│  ─────────────    │  一句话说明                              │
│  图像             │  ┌──────────────────────┬──────────────┐ │
│   ▣ 批量图片压缩  │  │  主区                │  设置面板     │ │
│   ◫ 图片拼接      │  │                      │  300px       │ │
│  数据             │  └──────────────────────┴──────────────┘ │
│   ▤ 素材信息卡片  │                                          │
│  ─────────────    │  状态栏                                   │
└───────────────────┴──────────────────────────────────────────┘
   左侧边栏 248 / 52
```

- 左侧边栏三形态：展开 248px、收起 52px（仅图标 + Tooltip）、视口 <760px 时变左抽屉（288px + 遮罩 + 焦点陷阱）。
- 主题三态：跟随系统 / 浅色 / 深色，写入 `toolbox.ui.theme`。
- 快捷键：`Ctrl+B` 折叠边栏、`Alt+1…9` 切换工具、`Esc` 关闭浮层、`Ctrl+V` 粘贴图片或表格。

## 新增一个功能

外壳、路由、导航、设置全部自动适配，**不需要改动任何外壳代码**：

1. 复制 `src/tools/_template/` 为 `src/tools/<your-id>/`。
2. 编辑 `manifest.ts`：`id` / `title` / `subtitle` / `icon` / `group` / `order`。
3. 实现 `<YourId>Page.tsx`，接收 `ToolPageProps`（`setStatus`、`registerCommands`、`onNotify`）。

`src/tools/registry.ts` 用 `import.meta.glob(['./*/manifest.ts', '!./_*/manifest.ts'])` 自动发现，工具页通过 `load()` 懒加载成独立 chunk。以 `_` 开头的目录会被忽略，因此 `_template` 不会出现在导航里。

Manifest 还预留了 `capabilities.paletteCommands`（未来命令面板）与 `capabilities.fileHandlers`（未来桌面壳的文件关联）。

## 项目结构

```
src/
  app/          AppShell · Rail · ThemeProvider · SettingsDialog · useBridgeProbe · hash 路由
  components/   EmptyState · DropZone · SettingsCard · Badge · Metrics · ProgressBar
  core/         与 React 无关的纯逻辑，可单测、可移植
    image/      文件名规则 · 分辨率表 · 目标解析 · 压缩策略 · Worker 池 · ZIP/目录输出
                · 几何变换（裁剪/缩放/旋转）· 水印渲染 · 重命名模板
    tabular/    编码探测 · 分隔符 · 表头定位 · 列映射 · 聚合 · XLSX 多表合并
    stitch/     排序 · 排版 · 尺寸上限降级
    bridge/     本地剪贴板桥客户端（上传 JPEG / ZIP，CORS 预检回落）
    format.ts   formatBytes · timestampForFile · clockForFile
  tools/
    image-compressor/   压缩器 + dropEntries（自有拖入递归）
    image-stitcher/     拼接器 + dropEntries · directoryInput · previewBudget（20MB 收缩）
    image-processor/    处理页 + WatermarkDialog（水印画布编辑器）· preferences
    material-cards/     卡片页
    _template/          新增功能的模板
  workers/      compress.worker.ts（OffscreenCanvas 编码）
tests/          9 组单测：image / tabular / stitch / xlsx / settings / previewBudget
                / geometry / watermark / renameTemplate
docs/design.md  设计文档：令牌、侧栏规格、各工具线框、扩展契约
docs/image-processor.md  图片处理工具技术说明
public/         favicon.svg · favicon.ico
windows-client/ Windows 原生客户端（Rust + Win32，内嵌整个工具箱）
macos-client/   macOS 客户端（Swift/AppKit 界面 + Rust 后台）
```

## 桌面客户端

`windows-client/` 与 `macos-client/` 是两个独立编译的原生客户端，共用同一份
`dist-single/` 单文件页面与同一套本地桥接协议（version=4，端口 `127.0.0.1:48731–48735`）。
两者都把整个工具箱编译进去，断网可用，同时让页面把生成的 JPEG / ZIP 写入系统文件剪贴板。

```bash
corepack pnpm build:single            # 先生成单文件页面（两端共用）
```

| 平台 | 构建 | 运行时 |
| --- | --- | --- |
| Windows | `cd windows-client && cargo build --release` | Rust + Win32 单 EXE，关闭窗口即退出 |
| macOS | `bash macos-client/app/build-app.command` | Swift/AppKit + Rust 后台，关闭窗口驻留菜单栏 |

详见 [windows-client/README.md](windows-client/README.md) 与
[macos-client/README.md](macos-client/README.md)。

macOS 端在 Windows 协议上扩展了 `X-File-Name` / `X-Archive-Name`，
保存文件时保留网页给出的原始文件名。

## 与旧实现的行为一致性

`core/` 是从旧单页版本抽离的纯逻辑，以下默认值与旧版逐项对齐，并由单测锁定：

- 分辨率对照表 14 条，匹配忽略朝向（`max×min`）。
- 文件名规则顺序：`预览`(20MB) → `落地页`(2MB) → 体积参数 → 分辨率表 → 回退值。
- JPEG/WebP 质量二分：10 次迭代、±5% 容差；PNG 缩放二分：4 次、±8%、最小 0.1。
- 已小于目标跳过；压缩后更大则保留原图。
- 拼接默认值：间距 15、外边距 15、标签高 20、标签字号 16、上限 8000、缩放阶梯 1 / 0.75 / 0.5。
- 拼接排序：高度升序 → 文件名自然序；高度变化换行；行宽溢出换行。
- CSV 导出固定表头、全字段引号、两位小数、UTF-8 BOM。

## 本地剪贴板桥（可选）

压缩器的「复制到文件剪贴板」依赖外部 Rust 客户端。页面会探测 `127.0.0.1:48731–48735` 的 `/api/health`，要求 `service === 'local-jpeg-clipboard'` 且 `version >= 4`。

未检测到服务时该按钮禁用，ZIP 导出与目录写入不受影响。服务契约见 `src/core/bridge/client.ts`。

## 浏览器支持

| 能力 | Chromium / Edge 110+ | Firefox / Safari |
|---|---|---|
| 全部三个工具 | ✅ | ✅ |
| 文件夹选择与回写 | ✅ | ❌（自动降级为 ZIP） |
| OffscreenCanvas Worker 压缩 | ✅ | ✅（较新版本） |
| 文件剪贴板桥 | ✅ | 取决于客户端 CORS |

## 版本控制

仓库：<https://github.com/Nchyn/we-imagebox>

**每轮修改后必须提交并推送**，避免本地误删导致工作丢失。

### 版本号规则

版本分两条独立的线，各自演进：

| 线 | 来源 | 何时 +1 |
|---|---|---|
| **网页** | `package.json`（三位 `x.x.x`） | 网页每改一次就升 |
| **客户端程序** | `windows-client/Cargo.toml`（两位 `x.x`） | 只有客户端本体改动才升 |

| 改动范围 | 处理 |
|---|---|
| 只有 Web 端（`src/`） | 网页 `6.2.0` → `6.2.1`；客户端保持 `6.2`。**仍要打 tag 重建 Release**，让 EXE/APP 内嵌新页面 |
| Web + 客户端都改 | 网页 `6.3.0`，客户端 `6.3`；两个 `Cargo.toml` 必须一致 |

- tag 跟**网页版本**走：`v6.2.1` ↔ `package.json` 的 `6.2.1`
- 纯网页改动时，产物名会不同：`wetool-web-6.2.1.zip` 但与
  `wetool-windows-6.2.0.exe`、`wetool-macos-6.2.0-arm64.zip` 同时发布 ——
  这是刻意的，客户端程序本身确实没变
- 客户端版本写在五处，需保持一致：
  `windows-client/Cargo.toml`、`macos-client/service/Cargo.toml`、
  两个 `Cargo.lock`（自身包条目）、`macos-client/app/Info.plist`
  （`CFBundleShortVersionString` 记 `6.2`，`CFBundleVersion` 记 `62`）
- 两处窗口标题里也带客户端版本（`Nchyn Toolbox 剪贴板 · 6.2`）
- 网页版本另见：`package.json`、侧栏底部、设置对话框「关于」
- `Cargo.lock` 忘了改会让 `cargo build --locked` 直接失败，这算好消息 —— 不会静默出错
- Release workflow 会校验两个 `Cargo.toml` 版本一致，并校验 tag 与 `package.json` 一致
- 推 `v*` tag 时 Release workflow 会校验 tag 与 `package.json` 一致，不一致直接失败

### 自动部署（GitHub Actions）

推送到 `main` 后由 GitHub Actions 构建并部署到 EdgeOne Pages，
**不需要 EdgeOne 绑定 Git 仓库**（避免第三方读取源码）。

```
push main
  → pnpm install && pnpm test && pnpm build
  → scripts/deploy-edgeone.mjs
     ① DescribePagesProjects      校验项目是 Upload 类型
     ② 把 dist/ 打成 artifact.zip  内存中完成，不落盘
     ③ DescribePagesCosTempToken  拿临时 COS 凭证
     ④ PUT 到 COS                 COS 签名 v5（HMAC-SHA1 + Content-MD5）
     ⑤ CreatePagesDeployment      DistType=Zip, ViaMeta=Upload
     ⑥ 轮询状态                   每 5 秒，最长 10 分钟
```

所需仓库 Secrets：

| Secret | 说明 |
|---|---|
| `EO_API_TOKEN` | EdgeOne Pages API Token（控制台生成）|
| `EO_PROJECT_ID` | 项目 ID，形如 `pages-xxxx`，且必须是 **Upload 类型** |

本地手动部署：

```bash
pnpm build
EO_API_TOKEN=... EO_PROJECT_ID=pages-xxx EO_CONFIRM_DEPLOY=1   node scripts/deploy-edgeone.mjs
```

先用 `EO_DRY_RUN=1` 可只打印流程、不真正部署。

脚本有意不做的事：
- **不重试 `CreatePagesDeployment`** —— 超时可能已创建成功，重复调用会多建部署
- **生产环境必须 `EO_CONFIRM_DEPLOY=1`** —— 防止本地误跑
- Token 只从环境变量读，不进仓库、不出现在日志（错误信息里会替换为 `[REDACTED]`）

### 内置压缩器（单文件构建）

客户端内嵌一份完整的工具箱页面，断网可用：

```bash
corepack pnpm build:single     # 产出 dist-single/{index.html, compress.worker.js, favicon.*}
```

页面全部内联，只有 `compress.worker.js` 作为独立资源由本地服务的 `/compress.worker.js`
路由提供。`dist-single/` 不进仓库（在 `.gitignore` 里），所以**它是个静默的陈旧缓存**：

> 改了 `src/` 之后若忘记重跑 `build:single` 就编译客户端，打出来的 exe/app 里装的是
> 旧页面，而且没有任何报错。

因此两个客户端的构建脚本现在都**先重建** `dist-single/`：

| 脚本 | 行为 |
| --- | --- |
| `windows-client/build.bat` | 先 `corepack pnpm build:single`，失败则中止不产出 EXE |
| `macos-client/app/build-app.command` | 同上；设 `SKIP_SINGLE=1` 可跳过（CI 已在上游统一构建时用）|

CI 里也加了一道校验：`deploy.yml` 会跑 `build:single` 并检查产物**不含任何外部
`.js`/`.css` 引用**（只允许 `compress.worker.js` 与 favicon）。一旦有人引入外链，
客户端断网时就会白屏，这道检查会先失败。

### 自动发布 Release（GitHub Actions）

推一个 `v*` tag，云端会把三个产物全部构建出来并发布 Release：

```
push tag v6.2.1
  → web      ubuntu-latest   测试 + build + build:single（校验自包含）
  → windows  windows-2022    cargo build（ilammy/msvc-dev-cmd 提供 rc.exe）
  → macos    macos-15        swiftc + cargo + codesign（arm64 原生构建）
  → release  ubuntu-latest   汇总三份产物 + SHA256SUMS.txt → Release
```

产出（<web> 与 <client> 可能是不同版本号）：

| 文件 | 内容 |
| --- | --- |
| `wetool-web-<web>.zip` | 纯静态站点，解压即可部署到任意静态托管 |
| `wetool-windows-<client>.exe` | Windows 10/11 x64，内嵌整个工具箱 |
| `wetool-macos-<client>-arm64.zip` | Apple Silicon，解压得 `JPEG Clipboard.app` |

tag 跟**网页版本**走（`v6.2.1` ↔ `package.json` 的 `6.2.1`），不一致直接失败。
客户端产物的版本号取自 `windows-client/Cargo.toml`；workflow 会校验它与
`macos-client/service/Cargo.toml` 一致，但**不与网页版本比较** —— 两个版本线独立。

所以纯网页改动也会打 tag 重建 Release：客户端内嵌的页面是新的，但 exe/app
自身的版本号不变。这样客户端版本历史里不会塞满「只改了网页」的条目。

手动触发也可以：Actions → Release → Run workflow，填 tag。

**为什么能在云端构建 macOS 包**：GitHub 的 `macos-15` runner 是 arm64 原生，
自带 Xcode 16.4（含 `swiftc`）与 Rust 1.100，直接编译即可，不需要交叉编译。
`windows-2022` 自带 Windows SDK，`winres` 写图标资源所需的 `rc.exe` 可用。

客户端二进制**不进仓库**，只作为 Release 附件发布 —— 仓库里始终只有源码。

项目已启用 `post-commit` 钩子（`.githooks/post-commit`，通过 `core.hooksPath` 生效）：向 `main` 提交后会自动 `git push origin main`。推送失败（离线等）不阻塞提交，只打印警告，下次提交会重试。

```bash
git add -A && git commit -m "feat: ..."   # 提交后自动推送
```

首次克隆后需要启用钩子：

```bash
git config core.hooksPath .githooks
```
