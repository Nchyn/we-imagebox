# 部署说明

本文档描述 Nchyn Toolbox 的构建与部署链路。部署配置**沿用仓库既有约定**，新增的图片处理工具不引入任何额外依赖或构建步骤。

---

## 1. 部署架构

```
本地开发 ──push──▶ GitHub (Nchyn/we-imagebox, main)
                        │
                        ▼
              GitHub Actions (.github/workflows/deploy.yml)
                        │
                   ┌────┴────┐
                   ▼         ▼
              pnpm test   pnpm build
                   └────┬────┘
                        ▼
                    dist/ 产物
                        │
                        ▼
              EdgeOne Pages (scripts/deploy-edgeone.mjs)
                        │
                        ▼
                https://wetool.edgeone.dev/
```

**触发条件**：push 到 `main` 分支，或在 Actions 页面手动 `workflow_dispatch`（可选 Production / Preview 环境）。
`concurrency: deploy-production` 保证同一时间只跑一个部署，新推送排队等待，不打断正在上线的旧构建。

`deploy.yml` 除了 `pnpm build`，还会跑一次 `pnpm build:single` 并校验产物自包含
（不含外部 `.js` / `.css` 引用），因为客户端内嵌的是这一份，见 §9。

---

## 1.1 发布桌面客户端（tag 触发）

`.github/workflows/release.yml` 在推 `v*` tag 时于云端完成三平台构建并发布 GitHub Release：

```
push tag v6.1.0
  → web      ubuntu-latest   测试 + build + build:single（自包含校验）
  → windows  windows-2022    cargo build（ilammy/msvc-dev-cmd 提供 rc.exe）
  → macos    macos-15        swiftc + cargo + codesign（arm64 原生构建）
  → release  ubuntu-latest   汇总三份产物 + SHA256SUMS.txt → Release
```

| 产物 | 内容 |
| --- | --- |
| `wetool-web-<ver>.zip` | 纯静态站点，解压即可部署到任意静态托管 |
| `wetool-windows-<ver>.exe` | Windows 10/11 x64，内嵌整个工具箱 |
| `wetool-macos-<ver>-arm64.zip` | Apple Silicon，解压得 `JPEG Clipboard.app` |

版本号以 `package.json` 为单一来源，tag 必须匹配（`v6.1.0` ↔ `6.1.0`），不一致直接失败。
手动触发：Actions → Release → Run workflow，填 tag。

客户端二进制**不进仓库**，只作为 Release 附件发布。

---

## 2. 前置环境

| 项 | 版本 / 说明 |
|---|---|
| Node.js | **24**（CI 固定；本地建议 ≥20） |
| pnpm | **12.23.0**（CI 通过 corepack 安装，版本由 `env.PNPM_VERSION` 指定） |
| 包管理器入口 | `corepack pnpm <cmd>`（无需全局安装 pnpm） |
| npm registry | CI 直连 `registry.npmjs.org`；本地可用 `.npmrc` 内配置的代理 |

---

## 3. 本地构建

```bash
corepack pnpm install --frozen-lockfile   # 严格按 lockfile 安装
corepack pnpm test                        # 130 条单测（含图片处理工具 46 条）
corepack pnpm build                       # tsc -b && vite build → dist/
```

### 两套产物

| 命令 | 输出 | 用途 |
|---|---|---|
| `pnpm build` | `dist/`（多文件，按工具分 chunk） | 静态托管（EdgeOne / Nginx / OSS） |
| `pnpm build:single` | `dist-single/`（全部内联为单 HTML） | 嵌入 Windows 客户端 EXE（`include_bytes!`） |

`vite.config.ts` 中 `base: './'`，因此 `dist/` **可直接部署到任意静态服务器或子目录**，无需改写资源路径。

### 关键构建配置

```ts
build: {
  target: 'es2022',
  chunkSizeWarningLimit: 900,      // single 模式放宽到 4096
  assetsInlineLimit: 4096,
  cssCodeSplit: true,
}
worker: {
  format: 'iife',                  // 图片压缩 Worker 用 iife，兼容单文件内联
}
```

新增工具通过 `import.meta.glob` 自动发现，**每个工具独立 chunk 懒加载**，首屏只加载外壳。
图片处理工具当前产物 **15.61 KB gzip**（预算 ≤120 KB）。

---

## 4. EdgeOne Pages 部署

### 4.1 必需 Secrets

在 GitHub 仓库 **Settings → Secrets and variables → Actions** 配置：

| Secret | 说明 |
|---|---|
| `EO_API_TOKEN` | EdgeOne API Token（Pages 部署权限） |
| `EO_PROJECT_ID` | EdgeOne 项目 ID |

CI 中的「检查 Secrets」步骤会先校验存在性，缺失则直接失败并给出提示，不会带着空值调用部署脚本。

### 4.2 部署脚本

`scripts/deploy-edgeone.mjs` 读取 `dist/` 与上述环境变量，调用 EdgeOne Pages API 上传。
该脚本为既有实现，本工具的加入未修改它。

### 4.3 手动触发

Actions → `Deploy` → `Run workflow` → 选择环境（Production / Preview）。

---

## 5. 本地静态预览（不经 CI）

```bash
corepack pnpm build
corepack pnpm preview        # 本地起静态服务器预览 dist/
```

> 注意：`preview` 的端口与 `dev` 不同（Vite 默认 `4173`）。
> 若需要从局域网 / 隧道访问，参考下节。

---

## 6. 远程访问 dev server（开发调试）

`vite.config.ts` 已配置：

```ts
server: {
  port: 5180,
  host: true,          // 监听所有网卡（0.0.0.0 + ::）
  allowedHosts: true,  // 允许非 localhost 的 Host 头（端口映射 / 隧道必需）
}
```

### 为什么需要这两项

1. **`host: true`** — Vite 默认 `host: 'localhost'`，在 Node 17+ 会解析成 IPv6 回环 `::1`，外部连接（局域网、端口映射、隧道）无法接入。表现为 `netstat` 只看到 `[::1]:5180 LISTENING`。
2. **`allowedHosts: true`** — Vite 6+ 会校验 `Host` 头，非白名单域名返回 `Blocked request. This host is not allowed.`，端口映射与 ngrok/cloudflare 隧道几乎必然触发。

### 局域网直连还需放行防火墙

以管理员 PowerShell 执行一次：

```powershell
New-NetFirewallRule -DisplayName "Vite Dev 5180" `
  -Direction Inbound -LocalPort 5180 -Protocol TCP `
  -Action Allow -Profile Private,Domain
```

只放行受信任网络（`Private,Domain`），**不要用 `Public`**。

### 安全提醒

`allowedHosts: true` 等于关闭 Host 校验，**仅适用于本地开发**。若该 dev server 会暴露公网，请改为具体域名：

```ts
allowedHosts: ['your-domain.example.com']
```

远程访问时若热更新（HMR）不工作，是因为 WebSocket 仍指向 localhost，需补：

```ts
hmr: { clientPort: 443 }   // 隧道走 HTTPS 时；路由器端口映射填映射后的端口号
```

---

## 7. 发布前检查清单

```bash
corepack pnpm test      # 必须全绿
corepack pnpm build     # 必须零警告
```

- [ ] 无 `console.error` / 未捕获 Promise 拒绝（dev 下看 DevTools）
- [ ] 新工具出现在侧栏正确分组与顺序（图片处理 order=30）
- [ ] 深链接可用：`/#/tool/image-processor`
- [ ] 打包产物未包含测试资产（`public/__fixtures/` 等）
- [ ] `dist/` 体积无异常增长（当前主 chunk ≈183 KB gzip）

---

## 8. 版本号

版本在 `package.json` 的 `version` 字段（当前 `6.1.0`），侧栏底部会显示 `Nchyn Toolbox · <version>`。

新增功能时按仓库既有规则递增（详见 README「版本控制」章节）。
