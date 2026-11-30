# Nchyn Toolbox · macOS 客户端 6.2

配套 Web 端 6.2.0 的文件剪贴板客户端：内嵌整个工具箱单文件页面，断网可用；
同时提供本地 HTTP 服务，让浏览器把生成的 JPEG / ZIP 写入系统剪贴板。

与 [windows-client](../windows-client/) 共用同一份 `dist-single/` 产物、同一套桥接协议
（version=4，端口 `127.0.0.1:48731–48735`）。区别在运行时：Windows 是 Rust + Win32
单 EXE；macOS 是 Swift/AppKit 界面 + Rust 后台 + Swift 剪贴板助手，支持菜单栏后台驻留。

```
macos-client/
  app/          Swift/AppKit 界面、剪贴板助手、打包脚本
    ClientApp.swift      窗口 / 菜单栏 / 设置读写 / 缓存管理
    Clipboard.swift      NSPasteboard 写入助手（独立可执行）
    Info.plist           .app 包元数据
    build-app.command    构建 .app（编译 Swift + 调用 cargo）
  service/      Rust 本地 HTTP 服务
    src/main.rs          服务实现（无 Python、无解码器）
    build.rs             把 dist-single/ 内联进二进制
    tests/service.rs     7 个集成测试
    Cargo.toml / .lock
```

## 构建

```bash
bash macos-client/app/build-app.command
```

脚本会**先重建单文件页面**（`corepack pnpm build:single`），再编译 Rust 后台、
两个 Swift 产物并组装签名 `.app`。页面不可省：`.app` 内嵌的就是 `dist-single/`，
而该目录不进仓库，漏掉会静默打包旧版网页。

产物：`macos-client/app/JPEG Clipboard.app`（ad-hoc 签名、未公证，arm64）。

需要 Rust 工具链与 Swift 编译器（Xcode Command Line Tools）。
应用运行时不依赖两者，也不依赖 Python。

若页面已在别处构建好（如 CI 上游 job），设 `SKIP_SINGLE=1` 可跳过重复构建：

```bash
SKIP_SINGLE=1 bash macos-client/app/build-app.command
```

单独跑后台测试：

```bash
cargo test --locked --manifest-path macos-client/service/Cargo.toml
```

## 使用

打开构建后的 `JPEG Clipboard.app`，选择「内置压缩器」或「自定义压缩器 URL」，
保存并重启，再打开压缩器。仅绑定 `127.0.0.1:48731–48735`，端口占用时自动退避。

授权按协议、主机、端口匹配，不限制同源路径；无配对弹窗、无令牌、无 URL fragment。
`Origin: null` 一律拒绝，旧授权设置会被清除。

处理完成后在支持文件粘贴的 macOS 程序里 `⌘V`。ZIP 保留网页上传的原始字节，
不解压、不重打包。

窗口按内容自适应高度，跟随系统深浅色。关闭窗口后仍在菜单栏运行；菜单栏退出才停止服务。

缓存位于 `~/Library/Caches/LocalJPEGClipboard`，上限 1GB。清理时保留当前剪贴板
引用的文件；缓存不是永久归档。服务重启后旧 `fileId` 失效，但已在剪贴板中的文件仍可粘贴。

## 桥接协议

与 Windows 端一致，`Origin` 必须匹配授权值。所有请求的 `Host` 必须精确等于
`127.0.0.1:<实际端口>`。

| 请求 | 行为 |
| --- | --- |
| `POST /api/health`，JSON `{}` | `service:"local-jpeg-clipboard", version:4, archives:true, clipboard:"file-url", codec:false, names:true` |
| `POST /api/files`，`image/jpeg` | `4 <= bytes < 20,000,000`，校验 `FF D8 FF` / `FF D9`（不解码）。`X-File-Name`（URL 编码）决定保存名，缺失或非法回落 `<fileId>.jpg`。返回 201 `fileId,name,bytes,sha256` |
| `POST /api/archives`，`application/zip` | `0 < bytes <= 250,000,000`，校验原始中央目录（条目 ≤ 10000、展开 ≤ 250MB、防穿越/重复/加密/ZIP64）后**原样保存**。名字优先 `X-Archive-Name`，否则取 ZIP 内唯一根目录名，再回落「文件夹」 |
| `POST /api/clipboard/file`，JSON `{fileId}` | 仅接受本次进程发出的 ID；调用 `clipboard-helper` 写入 NSPasteboard 并回读校验，要求 `written:true` 且 `verified:true` |
| `OPTIONS` | 校验来源与 Host 后返回 204；允许 `POST, OPTIONS` 与 `Authorization, Content-Type, X-File-Name, X-Archive-Name` |

相对 Windows 的扩展：新增 `X-File-Name` / `X-Archive-Name`，保存时保留网页给出的
文件名；`/api/health` 回报 `names:true`。

## 内置页面

| 路径 | 内容 |
| --- | --- |
| `/`、`/index.html`、`/indexv2.html` | `dist-single/index.html`（JS/CSS 全内联） |
| `/compress.worker.js`、`/assets/compress.worker.js` | 压缩用 Web Worker |
| `/favicon.svg`、`/favicon.ico` | 工具箱图标 |

响应带 `Content-Security-Policy` 与 `X-Content-Type-Options: nosniff`，
`connect-src` 只放行自身与 `127.0.0.1:48731–48735`。

## 限制与安全边界

- 固定最多 8 个 worker；socket 空闲读写超时 15s，请求体总时限 60s。慢上传不阻塞
  health 与 accept 循环。
- 要求 `Content-Length`，拒绝 `Transfer-Encoding` 与重复头。头上限 16KiB，JSON 上限 4096 字节。
- 缓存路径用 `openat` / `fstatat` / `renameat` / `unlinkat` + `O_NOFOLLOW` 逐级校验，
  目录 0700、文件 0600，拒绝符号链接、硬链接与特殊文件。发现可疑缓存直接拒绝，不绕道删除。
- JPEG 只验证头尾标识与大小，不做客户端解码。
- ZIP 验证中央目录、路径与声明体积后原样保存，**不提取、不重打包、不校验 CRC**，
  不替代杀毒软件。

## 与 Windows 的行为差异

| | Windows | macOS |
| --- | --- | --- |
| 运行时 | Rust + Win32 单 EXE | Swift/AppKit + Rust 后台 |
| 关闭窗口 | 退出进程 | 留在菜单栏继续服务 |
| 文件名头 | 支持 `X-File-Name` / `X-Archive-Name` | 同 |
| 并发 | 串行 worker，缺读超时 | 8 worker + 15s/60s 超时 |
| 剪贴板写入 | 专用 STA 线程 `CF_HDROP` | `NSPasteboard` + 回读校验 |

两端 UI 使用各自原生控件，不追求像素级一致。

## 已知限制

- 分发版为 ad-hoc 签名、未公证，首次打开需在「系统设置 → 隐私与安全性」放行。
- 当前只产出 arm64（Apple Silicon）；Intel 需自行交叉构建。
- `Cargo.lock` 锁定的是 macOS 构建用依赖版本。

## 版本

| 版本 | 说明 |
| --- | --- |
| 6.2 | 内嵌 6.2.0 工具箱，新增图片处理工具 |
| 6.1 | 内嵌 6.1.0 工具箱，Swift UI + Rust 后台，与 Windows 端协议对齐 |
| 5.6 | 上一代，Python 服务 |

Web 端与客户端同步升级时，客户端记 `x.x`、Web 记 `x.x.x`。
