# Nchyn Toolbox · Windows 客户端 6.2

配套 Web 端 6.2.0。把整个工具箱（批量图片压缩 / 图片拼接 / 图片处理 / 素材信息卡片）编译进一个 EXE，断网可用；
同时提供本地 HTTP 服务，让浏览器页面把生成的 JPEG / ZIP 写入系统文件剪贴板。

Rust + Win32 原生窗口（`windows-sys`），不是 WebView。客户端不编解码、不上传云端，
只接收网页已经生成好的字节，写入本机缓存后通过 `CF_HDROP` 放进文件剪贴板。

## 构建

```bash
# 一条命令：先重建单文件页面，再编译 EXE
windows-client\build.bat
```

`build.bat` 会先执行 `corepack pnpm build:single` 生成 `dist-single/`，失败则直接中止、
不产出 EXE。这一步不能省：EXE 内嵌的就是 `dist-single/`，而该目录不进仓库，
漏掉会静默打包旧版网页。

也可以手动分两步：

```bash
corepack pnpm build:single        # 仓库根，产出 dist-single/
cd windows-client
cargo build --release             # 产物：target/release/jpeg-clipboard-windows.exe
```

`build.rs` 会自动从 `../dist-single/` 读取四个资源并复制到 `OUT_DIR`，
再由 `include_bytes!` 内联进 EXE，无需手工拷贝文件。若 `dist-single/` 不存在，
构建会直接报错并提示。

需要 Rust 工具链与 MSVC Build Tools（`rustup` 默认的 `x86_64-pc-windows-msvc` 目标）。
若 `link.exe` 被 Git 的 `link.exe` 抢走，用 VS 的 `vcvars64.bat` 初始化环境后再编译
（`build.bat` 已代劳）。

## 使用

1. 在 Windows 10 / 11 x64 上启动发布版 EXE。默认使用**内置页面**（已编译进 EXE），
   浏览器打开 `http://127.0.0.1:48731/` 即可；也可切换为自定义 URL。
2. 自定义 URL 需输入完整地址并点「保存并重启」。HTTP 只允许 `localhost`、`127.0.0.1`。
   **授权的是完整来源（协议、主机、端口），不是路径**；同来源下其他页面具有相同权限。
3. 点「打开压缩器」，允许浏览器提示的本地网络访问。网页自动探测 `127.0.0.1:48731`–`48735`，
   无需参数或令牌。
4. 处理完成后在支持文件粘贴的 Windows 程序里 `Ctrl+V`。ZIP 保留网页上传的原始字节，
   不会解压、重打包或更改格式。
5. 「打开缓存」查看文件。「清除缓存」须确认；当前 `CF_HDROP` 引用的文件会保留。

窗口带 URL 编辑框、保存重启 / 打开网页 / 停止 / 打开缓存 / 清除缓存 / 重置允许来源按钮，
以及可选择、`Ctrl+A`、`Ctrl+C` 的只读日志。关闭窗口即停止服务，不留托盘后台进程。

配置位于 `%LOCALAPPDATA%\JPEGClipboardWindows\compressor-url.txt`，
缓存位于同目录下 `Cache/`。无注册表配置。

## 桥接协议

网页通过 `POST` 调用本地服务，允许来源必须与客户端 UI 中授权的一致（`Origin` 头校验）。

| 请求 | 行为 |
| --- | --- |
| `POST /api/health`，JSON `{}` | `service:"local-jpeg-clipboard", version:4, archives:true, clipboard:"file-url", codec:false`。<br>服务端记录本次调用时间，用于判断网页是否仍在线（< 35s） |
| `POST /api/files`，`image/jpeg` | `4 <= bytes < 20,000,000`，校验 `FF D8 FF` / `FF D9`，流式落盘。<br>文件名取 `X-File-Name`（URL 编码），缺失或非法则回落 `<fileId>.jpg`。返回 201 `fileId,name,bytes,sha256` |
| `POST /api/archives`，`application/zip` | `0 < bytes <= 250,000,000`，读取 ZIP 中央目录校验安全性（条目 ≤ 10000、展开 ≤ 250MB、防路径穿越）后**原样保存**。<br>文件名优先用 `X-Archive-Name`；缺失时取 ZIP 内唯一根目录名，再回落「文件夹」。返回 201 `fileId,name,bytes,sha256` |
| `POST /api/clipboard/file`，JSON `{fileId}` | 仅允许本次服务注册的 ID；专用 STA 线程写入 `CF_HDROP` 后关闭并回读验证。返回 `verified:true, written:true, format:"CF_HDROP", files:1` |
| `OPTIONS` | 校验来源与 Host 后返回 204；允许 `POST, OPTIONS` 与 `Authorization, Content-Type, X-File-Name, X-Archive-Name` |

服务重启后旧 `fileId` 失效，但已在剪贴板中的文件仍可粘贴。

## 内置页面

`main.rs` 提供以下静态资源：

| 路径 | 内容 |
| --- | --- |
| `/`、`/index.html`、`/indexv2.html` | `dist-single/index.html`（JS/CSS 全部内联） |
| `/compress.worker.js` | 压缩用的 Web Worker |
| `/favicon.svg`、`/favicon.ico` | 工具箱图标 |

页面与图标在编译期由 `build.rs` 复制到 `OUT_DIR` 并内联，EXE 不依赖任何外部文件。

## 图标

图标设计取自侧栏「图片拼接」的 `ImageStackRegular`：`#292929` 圆角底 + 白色图形。
`public/favicon.ico` 含 7 档尺寸（16–256），由 `build.rs` 通过 `winres` 写入 EXE 资源；
窗口图标用 `LoadImageW` + `MAKEINTRESOURCE（整数 ID 1）` 加载 —— 字符串形式 `"#1"`
在部分系统上解析不到，会静默回落到系统默认图标。

## 版本

| 版本 | 说明 |
| --- | --- |
| 6.2 | 内置 6.2.0 工具箱，新增图片处理工具 |
| 6.1 | 内置新工具箱（6.1.0），单文件构建，图标统一 |
| 5.6 | 上一代压缩器，内置旧 `indexv2.html` |

Web 端与 EXE 同步升级时，EXE 记 `x.x`、Web 记 `x.x.x`。
