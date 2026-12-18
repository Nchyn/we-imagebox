import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { FluentProvider } from '@fluentui/react-components';
import { darkTheme, lightTheme } from './brandTheme';
import { loadTheme, saveTheme, type ThemePreference } from '../core/settings';

interface ThemeContextValue {
  preference: ThemePreference;
  /** 实际生效的主题：临时覆盖优先于用户偏好 */
  resolved: 'light' | 'dark';
  setPreference: (value: ThemePreference) => void;
  /**
   * 临时覆盖主题（不写入用户设置）。传 null 取消覆盖。
   * 用于「进入某工具时强制浅色、退出恢复用户设定」。
   */
  overrideTheme: (value: 'light' | 'dark' | null) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function systemPrefersDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(() => loadTheme());
  const [systemDark, setSystemDark] = useState(systemPrefersDark);
  /**
   * 工具的临时主题覆盖。null 表示没有覆盖，走用户偏好。
   * 不持久化 —— 工具卸载时由工具自己清空，刷新页面也会重置。
   */
  const [override, setOverride] = useState<'light' | 'dark' | null>(null);

  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const resolved: 'light' | 'dark' =
    override ?? (preference === 'system' ? (systemDark ? 'dark' : 'light') : preference);

  useEffect(() => {
    document.documentElement.style.colorScheme = resolved;
    document.documentElement.dataset.theme = resolved;
  }, [resolved]);

  const setPreference = useCallback((value: ThemePreference) => {
    setPreferenceState(value);
    saveTheme(value);
  }, []);

  const overrideTheme = useCallback((value: 'light' | 'dark' | null) => {
    setOverride(value);
  }, []);

  const value = useMemo(
    () => ({ preference, resolved, setPreference, overrideTheme }),
    [preference, resolved, setPreference, overrideTheme],
  );

  return (
    <ThemeContext.Provider value={value}>
      <FluentProvider theme={resolved === 'dark' ? darkTheme : lightTheme} style={{ height: '100%' }}>
        {children}
      </FluentProvider>
    </ThemeContext.Provider>
  );
}

export function useThemePreference(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useThemePreference 必须在 ThemeProvider 内使用');
  return context;
}
