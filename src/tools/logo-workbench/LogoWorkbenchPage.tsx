import { useEffect, useRef, useState } from 'react';
import type { ToolPageProps } from '../types';
import workbenchHtml from './workbench.html?raw';

/**
 * 徽矩工场 —— 批量图片工作台（单文件 HTML）。
 *
 * 源文件是独立的 徽矩工场.html，原样拷贝为同目录 workbench.html，未做任何改写；
 * 更新上游只需替换这一个文件，无需改工具箱其它代码。
 *
 * 这个页面原本是一个自包含的单文件应用：全部 CSS / JS / 状态都在一个
 * HTML 里，有自己的全局变量、DOM id 与 localStorage 键（lw_*，与工具箱的
 * toolbox.* 前缀不冲突）。合入工具箱时不改写它的内部逻辑，而是通过 iframe
 * 的 srcdoc 原样载入：
 *
 * 1) 样式与脚本完全隔离 —— 它的全局 CSS、`$` 等顶层常量不会和工具箱冲突，
 *    工具箱的 Fluent 样式也不会影响它。
 * 2) srcdoc 继承父页面的源（origin），所以它的 localStorage 仍可持久化，
 *    File System Access（showDirectoryPicker / showSaveFilePicker）与下载
 *    也都按同源处理，功能与独立打开时一致。
 * 3) 用 `?raw` 把 HTML 作为字符串打进按需加载的工具 chunk：多文件构建里
 *    单独成块、不拖累首屏；单文件构建（EXE / APP）里随 index.html 一起
 *    内联，保持离线自包含，不依赖 public/ 下的外部文件。
 *
 * 与在线 PS 的区别：那边是同源镜像目录，能读 contentDocument 轮询就绪；
 * 这里 HTML 已内联在内存中，onLoad 即可（另加轮询兜底，防止事件丢失）。
 */
export default function LogoWorkbenchPage({ setStatus }: ToolPageProps) {
  const [loaded, setLoaded] = useState(false);
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    setStatus(loaded ? '徽矩工场 · 就绪' : '徽矩工场 · 正在加载…');
  }, [loaded, setStatus]);

  /** 兜底：极少数情况下 onLoad 早于监听器挂载，轮询 readyState 放行遮罩 */
  useEffect(() => {
    if (loaded) return;
    const started = Date.now();
    const timer = setInterval(() => {
      let ready = false;
      try {
        ready = frameRef.current?.contentDocument?.readyState === 'complete';
      } catch {
        // 读不到 contentDocument 时交给 onLoad / 超时兜底
      }
      if (ready || Date.now() - started > 5000) setLoaded(true);
    }, 200);
    return () => clearInterval(timer);
  }, [loaded]);

  return (
    <div className="ie-wrap">
      {!loaded && (
        <div className="ie-loading" role="status" aria-live="polite">
          <span className="ie-loading__spinner" aria-hidden="true" />
          <span>正在加载徽矩工场…</span>
        </div>
      )}
      <iframe
        ref={frameRef}
        className="ie-frame"
        srcDoc={workbenchHtml}
        title="徽矩工场"
        onLoad={() => setLoaded(true)}
      />
    </div>
  );
}
