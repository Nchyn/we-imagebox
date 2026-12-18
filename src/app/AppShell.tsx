import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Menu,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Tooltip,
  Toaster,
  Toast,
  ToastTitle,
  useId,
  useToastController,
} from '@fluentui/react-components';
import {
  DesktopRegular,
  MoreHorizontalRegular,
  NavigationRegular,
  SettingsRegular,
  WeatherMoonRegular,
  WeatherSunnyRegular,
} from '@fluentui/react-icons';
import { Rail } from './Rail';
import { SettingsDialog } from './SettingsDialog';
import { useToolRoute } from './useToolRoute';
import { findTool } from '../tools/registry';
import { useThemePreference } from './ThemeProvider';
import type { ThemePreference } from '../core/settings';
import { readSetting, writeSetting } from '../core/storage';
import type { ToolCommand, ToolPageProps } from '../tools/types';
import { BridgeContext } from './BridgeProvider';
import { useBridgeProbe } from './useBridgeProbe';

import '../styles/shell.css';

const NARROW_QUERY = '(max-width: 760px)';

export function AppShell() {
  const [toolId, navigate] = useToolRoute();
  const tool = findTool(toolId);
  const [status, setStatus] = useState('就绪');
  const [commands, setCommands] = useState<ToolCommand[]>([]);
  const [railCollapsed, setRailCollapsed] = useState(() =>
    readSetting<boolean>('ui.railCollapsed', false),
  );
  /**
   * 工具的临时侧栏覆盖。null 表示无覆盖，走用户设定。
   * 不持久化，切换工具时清空（见下方 toolId 的 effect）。
   */
  const [railOverride, setRailOverride] = useState<boolean | null>(null);
  /** 实际生效的折叠态：覆盖优先 */
  const effectiveRailCollapsed = railOverride ?? railCollapsed;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [isNarrow, setIsNarrow] = useState(
    () => window.matchMedia(NARROW_QUERY).matches,
  );

  const { preference, resolved, setPreference, overrideTheme } = useThemePreference();
  const bridge = useBridgeProbe();

  const toasterId = useId('toaster');
  const { dispatchToast } = useToastController(toasterId);
  const drawerRef = useRef<HTMLDivElement | null>(null);

  // 窄屏监听
  useEffect(() => {
    const query = window.matchMedia(NARROW_QUERY);
    const onChange = (event: MediaQueryListEvent) => setIsNarrow(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  // 折叠状态写入 :root，供 CSS 变量使用
  useEffect(() => {
    document.documentElement.dataset.rail = effectiveRailCollapsed ? 'collapsed' : 'expanded';
  }, [effectiveRailCollapsed]);

  // 浏览器标题跟随当前工具，例如「图片压缩 · Nchyn Toolbox」
  useEffect(() => {
    document.title = tool?.shortTitle
      ? `${tool.shortTitle} · Nchyn Toolbox`
      : 'Nchyn Toolbox';
  }, [tool?.shortTitle]);

  /**
   * 手动折叠/展开：翻转「当前可见」的状态，并清掉工具留下的临时覆盖 ——
   * 用户主动操作优先。覆盖生效时不能只翻 railCollapsed（那是用户设置），
   * 否则界面看起来没反应。
   */
  const toggleRail = useCallback(() => {
    const next = !effectiveRailCollapsed;
    setRailOverride(null);
    setRailCollapsed(next);
    writeSetting('ui.railCollapsed', next);
  }, [effectiveRailCollapsed]);

  // 记录最近使用的工具
  useEffect(() => {
    if (tool) writeSetting('ui.lastTool', tool.id);
  }, [tool]);

  // 切换工具时重置命令与状态，并清掉上一个工具留下的临时覆盖
  useEffect(() => {
    setCommands([]);
    setStatus('就绪');
    setRailOverride(null);
    overrideTheme(null);
  }, [toolId, overrideTheme]);

  /** 工具页临时收起/展开侧栏（不写用户设置） */
  const overrideRail = useCallback((collapsed: boolean | null) => {
    setRailOverride(collapsed);
  }, []);

  /**
   * 工具页每次 effect 都会传一份新数组。若内容没变就不 setState，
   * 否则会形成「setCommands → 外壳重渲染 → 工具页 effect 再跑 → setCommands」的循环。
   */
  const registerCommands = useCallback((next: ToolCommand[]) => {
    setCommands((prev) => (sameCommands(prev, next) ? prev : next));
  }, []);

  /**
   * 错误提示用 state 自管：Fluent 的 dispatchToast 不返回 id，
   * 拿不到就无法从内容里关闭，而错误需要常驻到用户处理完。
   */
  const [errorToast, setErrorToast] = useState<string | null>(null);

  /**
   * 非错误提示共用同一个 toastId。
   *
   * 批量操作会连续弹多条：连续粘贴 3 张图就是 3 条「已下载 ZIP」。
   * 它们同时堆叠时，新的一条会把上面的往上挤，最新那条的位置一直在动，
   * 看起来就像「闪一下就没了」。用固定 id 让新提示替换旧提示，
   * 同一时刻只有一条，位置稳定。
   */
  const noticeToastId = `notice-${toasterId}`;

  const onNotify = useCallback(
    (message: string, intent: 'success' | 'error' | 'warning' | 'info' = 'info') => {
      if (intent === 'error') {
        setErrorToast(message);
        return;
      }
      dispatchToast(
        <Toast>
          <ToastTitle>{message}</ToastTitle>
        </Toast>,
        { intent, timeout: 4000, toastId: noticeToastId },
      );
    },
    [dispatchToast, noticeToastId],
  );

  const handleNavigate = useCallback(
    (id: string) => {
      navigate(id);
      setDrawerOpen(false);
    },
    [navigate],
  );

  // 全局快捷键
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable === true;

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        toggleRail();
        return;
      }

      if (event.altKey && /^[1-9]$/.test(event.key)) {
        event.preventDefault();
        const index = Number(event.key) - 1;
        const navItems = document.querySelectorAll<HTMLButtonElement>('[data-tool-nav]');
        navItems[index]?.click();
        return;
      }

      if (isTyping) return;

      if (event.key === 'Escape' && drawerOpen) {
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleRail, drawerOpen]);

  // 抽屉焦点陷阱
  useEffect(() => {
    if (!drawerOpen) return;
    const node = drawerRef.current;
    if (!node) return;
    const focusables = node.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    focusables[0]?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    node.addEventListener('keydown', onKeyDown);
    return () => node.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  const primary = commands.filter((command) => command.appearance === 'primary' && !command.overflow);
  const secondary = commands.filter((command) => command.appearance !== 'primary' && !command.overflow);
  const overflow = commands.filter((command) => command.overflow);

  const { content: ToolContent, loading: toolLoading } = useToolContent(tool?.load);

  /** 沉浸模式：工具自带完整 UI，隐藏外壳的命令栏与状态栏（左栏导航保留） */
  const immersive = Boolean(tool?.immersive) && !toolLoading;

  return (
    <BridgeContext.Provider value={bridge}>
      <div className="tb-shell">
        {isNarrow && drawerOpen && (
          <button
            type="button"
            className="tb-scrim"
            aria-label="关闭导航"
            onClick={() => setDrawerOpen(false)}
          />
        )}

        <div ref={drawerRef}>
          <Rail
            activeId={toolId}
            collapsed={!isNarrow && effectiveRailCollapsed}
            drawer={isNarrow && drawerOpen}
            onNavigate={handleNavigate}
            onToggleCollapse={toggleRail}
            onCloseDrawer={() => setDrawerOpen(false)}
            isNarrow={isNarrow}
          />
        </div>

        <div className={immersive ? 'tb-main tb-main--immersive' : 'tb-main'}>
          {!immersive && (
            <header className="tb-commandbar">
              {isNarrow && (
                <Button
                  appearance="subtle"
                  icon={<NavigationRegular />}
                  aria-label="打开导航"
                  onClick={() => setDrawerOpen(true)}
                />
              )}
              <div className="tb-commandbar__heading">
                <h1 className="tb-commandbar__title">
                  {tool?.title ?? '工具箱'}
                  {tool?.status === 'beta' && <BetaBadge />}
                </h1>
                <p className="tb-commandbar__subtitle">{tool?.subtitle ?? '请选择左侧的功能'}</p>
              </div>
              <div className="tb-commandbar__actions">
                {secondary.map((command) => (
                  <CommandButton key={command.id} command={command} />
                ))}
                {primary.map((command) => (
                  <CommandButton key={command.id} command={command} />
                ))}
                {overflow.length > 0 && (
                  <Menu>
                    <MenuTrigger disableButtonEnhancement>
                      <Button appearance="subtle" icon={<MoreHorizontalRegular />} aria-label="更多操作" />
                    </MenuTrigger>
                    <MenuPopover>
                      <MenuList>
                        {overflow.map((command) => (
                          <MenuItem
                            key={command.id}
                            icon={command.icon ? <command.icon /> : undefined}
                            disabled={command.disabled}
                            onClick={command.onClick}
                          >
                            {command.label}
                          </MenuItem>
                        ))}
                      </MenuList>
                    </MenuPopover>
                  </Menu>
                )}
              </div>
            </header>
          )}

          <main className="tb-content" tabIndex={-1}>
            <div className="tb-content__inner">
              {toolLoading || !ToolContent ? (
                <LoadingPanel />
              ) : (
                <ToolContent
                  setStatus={setStatus}
                  registerCommands={registerCommands}
                  onNotify={onNotify}
                  overrideTheme={overrideTheme}
                  overrideRail={overrideRail}
                />
              )}
            </div>
          </main>

          {!immersive && (
            <footer className="tb-statusbar">
              <span className="tb-statusbar__text">{status}</span>
              <div className="tb-statusbar__right">
                <Tooltip
                  content={
                    bridge.state === 'online'
                      ? `本地服务已连接 · ${bridge.connection?.baseUrl} · 点击重新检测`
                      : '本地剪贴板服务未检测到（可选）· 点击重新检测'
                  }
                  relationship="description"
                >
                  <span
                    className="tb-statusbar__right tb-statusbar__probe"
                    tabIndex={0}
                    role="button"
                    aria-label="重新检测本地服务"
                    onClick={() => void bridge.refresh()}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        void bridge.refresh();
                      }
                    }}
                  >
                    <span
                      className="tb-bridge-dot"
                      data-state={
                        bridge.state === 'online'
                          ? 'online'
                          : bridge.state === 'checking'
                            ? 'checking'
                            : 'offline'
                      }
                    />
                    本地服务
                  </span>
                </Tooltip>
                <Tooltip
                  content={`主题：${preference === 'system' ? '自动（跟随系统）' : preference === 'dark' ? '深色' : '浅色'} · 点击轮换`}
                  relationship="label"
                >
                  <Button
                    appearance="subtle"
                    size="small"
                    icon={
                      preference === 'system' ? (
                        <DesktopRegular />
                      ) : resolved === 'dark' ? (
                        <WeatherMoonRegular />
                      ) : (
                        <WeatherSunnyRegular />
                      )
                    }
                    aria-label="切换主题"
                    onClick={() => setPreference(nextThemePreference(preference))}
                  />
                </Tooltip>
                <Tooltip content="设置" relationship="label">
                  <Button
                    appearance="subtle"
                    size="small"
                    icon={<SettingsRegular />}
                    aria-label="打开设置"
                    onClick={() => setSettingsOpen(true)}
                  />
                </Tooltip>
              </div>
            </footer>
          )}
        </div>

        <SettingsDialog
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          preference={preference}
          onPreferenceChange={setPreference}
          bridge={bridge}
        />
        <Toaster toasterId={toasterId} position="bottom-end" />

        {/* 错误提示：常驻不自动消失，点击正文复制并关闭 */}
        {errorToast && (
          <div className="tb-error-toast" role="alert">
            <button
              type="button"
              className="tb-error-toast__body"
              title="点击复制错误信息并关闭"
              onClick={() => {
                void copyText(errorToast);
                setErrorToast(null);
              }}
            >
              {errorToast}
            </button>
            <button
              type="button"
              className="tb-error-toast__close"
              aria-label="关闭"
              title="关闭"
              onClick={() => setErrorToast(null)}
            >
              ×
            </button>
          </div>
        )}
      </div>
    </BridgeContext.Provider>
  );
}

function CommandButton({ command }: { command: ToolCommand }) {
  return (
    <Tooltip
      content={command.shortcut ? `${command.label} (${command.shortcut})` : command.label}
      relationship="label"
    >
      <Button
        appearance={command.appearance === 'primary' ? 'primary' : 'subtle'}
        icon={command.icon ? <command.icon /> : undefined}
        disabled={command.disabled}
        onClick={command.onClick}
      >
        {command.label}
      </Button>
    </Tooltip>
  );
}

function BetaBadge() {
  return (
    <span
      style={{
        fontSize: 'var(--fontSizeBase100)',
        fontWeight: 'var(--fontWeightSemibold)',
        color: 'var(--colorBrandForeground2)',
        border: '1px solid currentColor',
        borderRadius: 999,
        padding: '1px 8px',
        lineHeight: 1.5,
      }}
    >
      Beta
    </span>
  );
}

function LoadingPanel() {
  return (
    <div className="tb-surface">
      <div className="tb-surface__body">
        <div className="tb-muted">正在加载工具…</div>
      </div>
    </div>
  );
}

/** 懒加载工具组件，并在切换时清理。 */
function useToolContent(
  loadTool: (() => Promise<{ default: React.ComponentType<ToolPageProps> }>) | undefined,
) {
  const [content, setContent] = useState<React.ComponentType<ToolPageProps> | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!loadTool) {
      setContent(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    loadTool()
      .then((module) => {
        if (!cancelled) setContent(() => module.default);
      })
      .catch(() => {
        if (!cancelled) setContent(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadTool]);

  return useMemo(() => ({ content, loading }), [content, loading]);
}


/** 主题轮换：自动 → 深色 → 浅色 → 自动 */
function nextThemePreference(current: ThemePreference): ThemePreference {
  if (current === 'system') return 'dark';
  if (current === 'dark') return 'light';
  return 'system';
}

/**
 * 两份命令列表是否等价（id / 文案 / 图标 / 禁用态 / 溢出归位）。
 * 只比较会影响渲染的字段，onClick 每次都是新闭包，不比。
 */
function sameCommands(a: ToolCommand[], b: ToolCommand[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id ||
      x.label !== y.label ||
      x.icon !== y.icon ||
      x.appearance !== y.appearance ||
      x.shortcut !== y.shortcut ||
      Boolean(x.disabled) !== Boolean(y.disabled) ||
      Boolean(x.overflow) !== Boolean(y.overflow)
    ) {
      return false;
    }
  }
  return true;
}

/** 复制文本到剪贴板；失败时静默（错误提示本身不该再抛错误）。 */
async function copyText(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    /* 剪贴板不可用，忽略 */
  }
}
