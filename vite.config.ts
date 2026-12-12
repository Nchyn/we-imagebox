import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { copyFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

/**
 * single 模式专用：只把 favicon 复制进产物。
 *
 * public/ 里有 29MB 的 ps-mirror（稿定在线 PS 镜像），体积太大不该进 EXE。
 * 但 windows-client/build.rs 需要 favicon.svg / favicon.ico 写图标资源，
 * 所以不能简单地关掉整个 public 复制 —— 只挑这两个文件。
 */
function copyFaviconsOnly(): Plugin {
  return {
    name: 'copy-favicons-only',
    apply: 'build',
    async closeBundle() {
      const outDir = resolve('dist-single');
      await mkdir(outDir, { recursive: true });
      for (const name of ['favicon.svg', 'favicon.ico']) {
        await copyFile(resolve('public', name), resolve(outDir, name));
      }
    },
  };
}

/**
 * 两套产物：
 * - 默认（pnpm build）：多文件，走静态托管
 * - single（pnpm build:single）：全部内联为一个 HTML，
 *   供 Windows 客户端用 include_bytes! 嵌进 exe。
 *
 * single 模式下 Web Worker 也会被内联成 base64 data URL
 * （vite 的 worker.inline 行为），因此不依赖外部文件。
 */
export default defineConfig(({ mode }) => {
  const single = mode === 'single';

  return {
    base: './',
    /**
     * 构建期版本号，用于给镜像 URL 加 cache-bust 参数。
     * EdgeOne 对静态资源发一年期缓存，镜像内容更新后浏览器仍用旧副本。
     */
    define: {
      'import.meta.env.VITE_BUILD_ID': JSON.stringify(
        process.env.GITHUB_SHA?.slice(0, 8) ?? String(Date.now()),
      ),
    },
    plugins: single
      ? [react(), viteSingleFile({ removeViteModuleLoader: true }), copyFaviconsOnly()]
      : [react()],
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: single ? 4096 : 900,
      // 单文件模式下强制内联所有资源
      assetsInlineLimit: single ? Number.MAX_SAFE_INTEGER : 4096,
      cssCodeSplit: !single,
      /**
       * single 产物要嵌进 EXE，不能带上 29MB 的 ps-mirror。
       * 关掉整体复制，改由 copyFaviconsOnly 单独补 favicon。
       */
      copyPublicDir: !single,
      rollupOptions: single
        ? {
            output: {
              inlineDynamicImports: true,
              entryFileNames: 'index.js',
              assetFileNames: 'index[extname]',
            },
          }
        : undefined,
    },
    worker: {
      format: 'iife',
      rollupOptions: single
        ? { output: { entryFileNames: 'compress.worker.js', chunkFileNames: '[name].js' } }
        : undefined,
    },
    server: {
      port: 5180,
      watch: {
        // windows-client/target 是 Rust 构建产物，文件常被占用，
        // 监听它会触发 EBUSY 让 dev server 整个崩掉
        ignored: ['**/windows-client/**', '**/dist-single/**'],
      },
    },
  };
});
