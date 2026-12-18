import { useEffect, useRef, useState } from 'react';
import type { ToolPageProps } from '../types';
import { useThemePreference } from '../../app/ThemeProvider';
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
 *
 * 主题约定：
 * - 徽矩工场跟随 wetool 当前生效主题（用户设置 light / dark / system 解析后的 resolved）
 * - 用户在徽矩工场里点「白天 / 夜间」按钮时，自动回写 wetool 的主题用户设置
 * - 侧栏折叠不再覆盖，完全使用用户设置
 */
type WorkbenchWindow = Window & { setTheme?: (theme: 'light' | 'dark') => void };

export default function LogoWorkbenchPage({ setStatus }: ToolPageProps) {
  const { resolved: theme, setPreference } = useThemePreference();
  const [loaded, setLoaded] = useState(false);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  /** 最近一次由 wetool 同步过去的主题：回写时用它识别「自己触发的」属性变化 */
  const syncedThemeRef = useRef<'light' | 'dark' | null>(null);

  useEffect(() => {
    setStatus(loaded ? '徽矩工场 · 就绪' : '徽矩工场 · 正在加载…');
  }, [loaded, setStatus]);

  /** wetool 当前生效主题 → 徽矩工场（加载完成时、以及 wetool 主题变化时） */
  useEffect(() => {
    if (!loaded) return;
    const win = frameRef.current?.contentWindow as WorkbenchWindow | null;
    if (!win?.setTheme) return;
    syncedThemeRef.current = theme;
    const current = frameRef.current?.contentDocument?.documentElement.getAttribute('data-theme');
    if (current !== theme) win.setTheme(theme);
  }, [loaded, theme]);

  /**
   * 反向同步：用户在徽矩工场里切了主题按钮，更新 wetool 的用户主题设置。
   * setTheme 每次都会重写 data-theme 属性，MutationObserver 可捕获；
   * 若是 wetool 自己同步过来的值（与 syncedThemeRef 相同），忽略避免回环。
   */
  useEffect(() => {
    if (!loaded) return;
    const doc = frameRef.current?.contentDocument;
    if (!doc) return;
    const observer = new MutationObserver(() => {
      const next = doc.documentElement.getAttribute('data-theme');
      if (next !== 'light' && next !== 'dark') return;
      if (next === syncedThemeRef.current) return;
      syncedThemeRef.current = next;
      setPreference(next);
    });
    observer.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, [loaded, setPreference]);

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
