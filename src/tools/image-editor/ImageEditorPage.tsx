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
//
// 第三个关键点：查询参数。
// EdgeOne 给静态资源发的是 `Cache-Control: public, max-age=31536000`（一年），
// 改完镜像内容后浏览器与 CDN 都会继续用旧副本，表现为「代码已更新但页面没变」。
// 这里带一个构建期常量作为版本，发版后 URL 变化，强制取新的。
const MIRROR_VERSION = import.meta.env.VITE_BUILD_ID ?? 'dev';
const EDITOR_URL = `/ps-mirror/editor/ps.html?v=${MIRROR_VERSION}#/`;

export default function ImageEditorPage({ setStatus }: ToolPageProps) {
  const [loaded, setLoaded] = useState(false);
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    setStatus(loaded ? '在线 PS · 就绪' : '在线 PS · 正在加载内核…');
  }, [loaded, setStatus]);

  /**
   * 遮罩的消失条件不能只靠 iframe 的 onLoad。
   *
   * 壳页里有一堆 prefetch/preload 指向数十个 chunk，外层 load 事件要等它们全部
   * 完成，实测 30 秒都不触发，遮罩就一直盖着。这里改为同源轮询：内核 iframe
   * 里出现 Photopea 的根节点 .flexrow.app 就算就绪。另设 60 秒兜底强制放行，
   * 避免网络异常时永远卡在遮罩上。
   */
  useEffect(() => {
    if (loaded) return;
    const started = Date.now();
    const timer = setInterval(() => {
      const frame = frameRef.current;
      let ready = false;
      try {
        const shell = frame?.contentDocument;
        const kernel = shell?.querySelector<HTMLIFrameElement>('#ps-iframe');
        ready = Boolean(kernel?.contentDocument?.querySelector('.flexrow.app'));
      } catch {
        // 跨域时读不到 —— 交给兜底
      }
      if (ready || Date.now() - started > 60_000) {
        setLoaded(true);
      }
    }, 800);
    return () => clearInterval(timer);
  }, [loaded]);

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
