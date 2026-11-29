import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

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
    plugins: single ? [react(), viteSingleFile({ removeViteModuleLoader: true })] : [react()],
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: single ? 4096 : 900,
      // 单文件模式下强制内联所有资源
      assetsInlineLimit: single ? Number.MAX_SAFE_INTEGER : 4096,
      cssCodeSplit: !single,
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
