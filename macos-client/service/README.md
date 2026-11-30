# macOS 文件剪贴板服务 · 6.1.0

无 Python 的 arm64 Rust 后台，内嵌与 Windows 客户端同一份 `dist-single/` 单文件页面。
不含图像解码器、ZIP 解压器、统计脚本、Python 运行时、外部 HTTP 服务器或运行时资源目录。
写入剪贴板由编译后的 Swift `clipboard-helper` 独占完成。

## 构建与测试

在仓库根先生成单文件页面：

```sh
corepack pnpm build:single
```

然后：

```sh
cd macos-client/service
cargo test --locked
cargo build --locked --release
```

产物：`target/release/jpeg-clipboard-service`（`aarch64-apple-darwin`，
最低部署目标 macOS 12）。`Cargo.lock` 已锁定依赖。

## CLI

```text
jpeg-clipboard-service [--port PORT] [--cache-dir PATH] [--helper PATH]
                       [--origin URL] [--json-events] [--no-open]
```

- 默认绑定 `127.0.0.1:48731`，仅在地址被占用时依次回退到 48735。
  显式指定非默认端口时不做回退；`--port 0` 请求临时端口（供测试用）。
- 缓存默认 `$HOME/Library/Caches/LocalJPEGClipboard`，跨重启保留；`fileId` 仅进程内有效。
- helper 默认取可执行文件同目录的 `clipboard-helper`；`--helper` 可给包内绝对路径。
  直接调用、不经 shell：`clipboard-helper ABSOLUTE_GENERATED_FILE_PATH`。
  成功需零退出码且 stdout 是同时含 `written:true` 与 `verified:true` 的 JSON。
  helper 超时 15 秒，输出有上限，关闭时可取消。helper 的 stderr 不记录。
- `--origin URL` 校验 HTTPS 或回环 HTTP 且不含凭据，只保留规范化的
  scheme/host/port。本机来源始终接受。无需令牌或配对。
- `--json-events` 启用 stdin 父进程归属。GUI 必须传它并保持 stdin 打开；
  EOF 或 `{"command":"shutdown"}` / `{"cmd":"shutdown"}` 会立刻停止进程，
  不等卡住的 worker。输入行上限 8192 字节。旧的无用命令（含 clear）返回错误事件；
  清缓存由 Swift UI 在后台停止后代管，以保住当前剪贴板引用。
  任何不可信命令都无法提供删除路径。
- `--no-open` 为旧 CLI 兼容保留。默认不打开浏览器；GUI 自己拥有 Open 按钮。
- `--help` 把用法打到 stderr。运行时 stdout 只有 JSON Lines，无 banner、无访问日志、
  无带凭据的 URL、无请求体。

运行时不从磁盘读资源，只有 helper 与缓存例外。

## 内嵌路由

| GET 路径 | 构建输入 |
| --- | --- |
| `/`、`/index.html`、`/indexv2.html` | `dist-single/index.html` |
| `/compress.worker.js`、`/assets/compress.worker.js` | `dist-single/compress.worker.js` |
| `/favicon.svg` | `dist-single/favicon.svg` |
| `/favicon.ico` | `dist-single/favicon.ico` |

HTML 响应附带一次性 CSP（`connect-src` 只放行自身与 48731–48735）、
`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`。

## stdout 事件

```json
{"event":"ready","endpoint":"http://127.0.0.1:48731"}
{"event":"connected","origin":"https://compress.example"}
{"event":"clipboard","name":"folder.zip","bytes":12345}
{"event":"error","message":"..."}
```

`connected` 限速为每 5 秒一次。启动失败发 error 并以 1 退出。
HTTP 校验错误返回 JSON 错误响应，不当作原生 UI 启动失败事件。
EOF 立即以 0 退出并释放 socket。

## HTTP 协议与限制

每个请求的 `Host` 必须精确等于 `127.0.0.1:<实际端口>`。
POST 与 OPTIONS 要求精确匹配的允许 Origin；缺失/null/无关来源一律失败。
GET 拒绝非本机 Origin 与 `Sec-Fetch-Site: cross-site`。
CORS 放行 `POST, OPTIONS` 与 `Authorization, Content-Type, X-File-Name, X-Archive-Name`，
并支持显式的私有网络预检。

POST 端点：

- `/api/health`：JSON body，返回 `service:"local-jpeg-clipboard"`、version 4、
  `archives:true`、`clipboard:"file-url"`、`codec:false`、`names:true`。
- `/api/files`：`image/jpeg`（可选参数），**4 <= bytes < 20,000,000**。
  校验 JPEG SOI/EOI 标识但不解码。`X-File-Name`（URL 编码）给出保存名：
  百分号解码后只取最后一段路径，非法字符替换，限 100 字符，强制 `.jpg`；
  缺失或非法则回落 `<fileId>.jpg`。返回 201 与 fileId、name、bytes、sha256。
- `/api/archives`：`application/zip`，**0 < bytes <= 250,000,000**。
  ZIP 根目录无法确定时用 `X-Archive-Name`（URL 编码）命名；否则取唯一根目录名。
  校验原始中央元数据：≤10000 条目、声明展开 ≤250,000,000 字节。
  拒绝加密、重复、含 NUL、绝对/穿越/点/反斜杠/盘符路径及符号链接条目；
  ZIP64 / 多卷 / 不支持的畸形中央记录一律失败关闭。
  **不解压载荷、不校验 CRC、不重打包**：原始上传逐字节保留，含压缩载荷与注释。
  单一根目录产出 `root.zip`；混合根产出 `文件夹.zip`。同时返回 SHA256。
- `/api/clipboard/file`：JSON `{ "fileId": "process-issued-id" }`。
  未知 ID 返回 404；不接受调用方提供的文件系统路径。

要求 `Content-Length`；拒绝 `Transfer-Encoding` 与重复 HTTP 头。
头上限 16KiB，JSON 上限 4096 字节。支持 HTTP/1.0 与 1.1，每连接一个请求，
响应后关闭连接。固定最多 8 个每请求 worker，socket 读写空闲超时 15 秒，
头部截止 15 秒，请求体总时限 60 秒。慢上传不能阻塞 health 或 accept 循环。
上传与剪贴板写入只在缓存操作上串行。

缓存上限 **1,000,000,000 字节**，在单锁下统计全部常规子孙与在传上传。
128 位 OS 生成的随机十六进制 ID；增量 SHA256；临时文件独占创建，出错后清理。
缓存目录私有 0700，文件 0600。用相对描述符的 openat/fstatat/renameat/unlinkat
配 `O_NOFOLLOW` 校验每个缓存路径分量，防符号链接目录穿越与根替换，
拒绝硬链接或特殊缓存项。发现可疑缓存直接拒绝，不绕道删除。
不自动淘汰可能被剪贴板引用的文件。

## 测试

`tests/service.rs` 在临时回环端口启动真实 Rust 可执行文件，并用只返回协议 JSON 的
假 shell helper。它从不调用真实剪贴板助手，也不写系统剪贴板。覆盖：

1. 内嵌资源 / CSP / 来源校验 / HTTP 分帧
2. JPEG 原始字节与 SHA256、假 helper 协议
3. ZIP 原始字节、根目录命名、不安全路径 / 重复 / 加密 / 声明展开
4. 卡住的 header/upload 不阻塞 health 与 EOF 退出
5. 符号链接与 1GB 缓存上限失败关闭
6. 五个默认端口全占用时报错
7. 客户端提供文件名的解码与清洗

全部 7 个集成测试在原生 arm64 macOS 上通过。

安全实现注记：`zip` 2.6.1 会在 `len()`/迭代前按文件名去重成 IndexMap，
因此 `validate_central` 在调用 crate API **之前**校验原始中央记录，
避免重复条目或隐藏的展开体积从检查中消失。
