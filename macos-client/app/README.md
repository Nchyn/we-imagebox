# macOS 界面层（Swift / AppKit）

构建 `.app` 所需的 Swift 源码与打包脚本。后台服务在 [../service](../service/)。

| 文件 | 作用 |
| --- | --- |
| `ClientApp.swift` | 主窗口、菜单栏项、设置读写、缓存统计与清理、服务进程管理 |
| `Clipboard.swift` | 独立可执行助手：把给定文件路径写入 `NSPasteboard` 并回读校验 |
| `Info.plist` | Bundle 元数据（标识 `local.jpegclipboard.client`，版本 6.1） |
| `build-app.command` | 编译两个 Swift 产物、构建 Rust 后台、组装并 ad-hoc 签名 `.app` |

## 构建

```bash
corepack pnpm build:single          # 在仓库根先产出 dist-single/
bash macos-client/app/build-app.command
```

脚本会：

1. `cargo build --release --manifest-path ../service/Cargo.toml`
2. 用 `swiftc` 编译 `ClientApp.swift` → `Contents/MacOS/JPEGClipboard`
3. 用 `swiftc` 编译 `Clipboard.swift` → `Contents/Resources/mac-clipboard/clipboard-helper`
4. 把 Rust 可执行文件复制进 `Contents/Resources/mac-clipboard/`
5. 复制 `Info.plist`、`codesign --sign -`（ad-hoc）并校验
6. 把产物 `ditto` 到 `JPEG Clipboard.app`

构建过程中的中间产物写在 `.native-build.*` 与 `.module-cache/`，
目标 Bundle 每次重建前会先精确校验路径再删除。

## 运行时行为

- 端口在 `127.0.0.1:48731–48735` 间自动退避。
- 关闭窗口后进程驻留菜单栏；菜单栏「退出」才停止服务。
- 缓存位于 `~/Library/Caches/LocalJPEGClipboard`，上限 1GB；
  清理时跳过当前剪贴板引用的文件。
- 设置项（内置 / 自定义 URL、授权来源）存于 Bundle 外的用户配置。

`Contents/Resources/mac-clipboard/` 这个包内路径与源码目录名无关，
是由构建脚本创建的固定资源位置，`ClientApp.swift` 以此定位两个二进制。
