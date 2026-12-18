import { useEffect, useRef, useState } from 'react';
import type { ToolPageProps } from '../types';

/**
 * AI 生图工作台 —— 外部站点，用 iframe 嵌入。
 *
 * 目标站点：https://ant.image.nchyn.eu.org:55110/
 * 它是独立部署的 SPA（蚂蚁财富素材 AI 生图工具），自带完整 UI：
 * 左侧任务列表 / 配置 / 创作，顶部操作按钮，底部状态栏。
 *
 * 三点与工具箱的交互约定：
 * 1) 进入时强制浅色主题 —— 该站点本身是浅色 UI，深色外壳下反差刺眼。
 * 2) 进入时收起左侧导航 —— 它的左侧已有自己的任务/配置栏，两边叠一起太挤。
 * 3) 退出时恢复用户设定 —— 两项都走 override，不写用户设置，卸载自动失效。
 *
 * 与在线 PS 的区别：那个是同源镜像，能读 contentDocument 轮询就绪；
 * 这个是跨域 iframe，读不到内部 DOM，只能用 onLoad。
 */
const WORKBENCH_URL = 'https://ant.image.nchyn.eu.org:55110/';

export default function AiWorkbenchPage({ setStatus, overrideTheme, overrideRail }: ToolPageProps) {
  const [loaded, setLoaded] = useState(false);
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    setStatus(loaded ? 'AI 生图工作台 · 就绪' : 'AI 生图工作台 · 正在加载…');
  }, [loaded, setStatus]);

  /**
   * 进入时改主题 / 收侧栏，离开时恢复。
   * 用同一个 effect 的两个方向：挂载时覆盖，卸载时清空。
   * 依赖里不放 overrideTheme/overrideRail 的引用 —— 它们是 useCallback 稳定引用，
   * 但放进去会让 StrictMode 双调用时多跑一轮，保持空依赖最干净。
   */
  useEffect(() => {
    overrideTheme?.('light');
    overrideRail?.(true);
    return () => {
      overrideTheme?.(null);
      overrideRail?.(null);
    };
  }, []);

  return (
    <div className="ie-wrap">
      {!loaded && (
        <div className="ie-loading" role="status" aria-live="polite">
          <span className="ie-loading__spinner" aria-hidden="true" />
          <span>正在加载 AI 生图工作台…</span>
        </div>
      )}
      <iframe
        ref={frameRef}
        className="ie-frame"
        src={WORKBENCH_URL}
        title="AI 生图工作台"
        onLoad={() => setLoaded(true)}
        allow="clipboard-read; clipboard-write; fullscreen; storage-access"
      />
    </div>
  );
}
