import { useEffect, useRef, useState } from 'react';
import type { ToolPageProps } from '../types';

/**
 * 稿定在线 PS（Photopea 内核）本地镜像。
 *
 * 镜像位于 public/ps-mirror/，构建时原样复制进 dist，因此同源加载，
 * 无需第二个服务进程，也不存在跨域问题。
 *
 * 目录层级：工具箱 iframe → 稿定壳页(/ps-mirror/editor/ps) → Photopea 内核 iframe。
 * 三层均为无边框全屏，视觉上表现为单个编辑器。
 */
// 两个关键点：
// 1) 绝对路径——工具箱是 hash 路由（/#/tool/image-editor），相对路径会落到 SPA 首页。
// 2) 必须带 .html 扩展名——Vite dev server 的 SPA fallback 会把无扩展名路径
//    /ps-mirror/editor/ps 回退成工具首页，只有 /ps-mirror/editor/ps.html 才是镜像壳页。
const EDITOR_URL = '/ps-mirror/editor/ps.html#/';

export default function ImageEditorPage({ setStatus }: ToolPageProps) {
  const [loaded, setLoaded] = useState(false);
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    setStatus(loaded ? '在线 PS · 就绪' : '在线 PS · 正在加载内核…');
  }, [loaded, setStatus]);

  return (
    <div className="ie-wrap">
      {!loaded && (
        <div className="ie-loading" role="status" aria-live="polite">
          <span className="ie-loading__spinner" aria-hidden="true" />
          <span>正在加载在线 PS 内核…</span>
        </div>
      )}
      <iframe
        ref={frameRef}
        className="ie-frame"
        src={EDITOR_URL}
        title="在线 PS"
        onLoad={() => setLoaded(true)}
        allow="clipboard-read; clipboard-write; fullscreen"
      />
    </div>
  );
}
