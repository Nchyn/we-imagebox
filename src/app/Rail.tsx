import { Button, Tooltip } from '@fluentui/react-components';
import {
  AppsListRegular,
  ChevronLeftRegular,
  ChevronRightRegular,
  DismissRegular,
} from '@fluentui/react-icons';
import { groupedTools } from '../tools/registry';
import { GROUP_LABELS, type ToolMeta } from '../tools/types';

interface RailProps {
  activeId: string;
  collapsed: boolean;
  drawer: boolean;
  isNarrow: boolean;
  onNavigate: (id: string) => void;
  onToggleCollapse: () => void;
  onCloseDrawer: () => void;
}

export function Rail(props: RailProps) {
  const {
    activeId,
    collapsed,
    drawer,
    isNarrow,
    onNavigate,
    onToggleCollapse,
    onCloseDrawer,
  } = props;

  const groups = groupedTools();
  let navIndex = 0;

  const className = [
    'tb-rail',
    collapsed ? 'tb-rail--collapsed' : '',
    drawer ? 'tb-rail--drawer' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <nav className={className} aria-label="功能导航">
      <div className="tb-rail__brand">
        <span className="tb-rail__logo" aria-hidden="true">
          <AppsListRegular />
        </span>
        <span className="tb-rail__titles">
          <span className="tb-rail__title">工具箱</span>
          <span className="tb-rail__version">Nchyn Toolbox · 1.0.0</span>
        </span>
        {isNarrow ? (
          <Button
            appearance="subtle"
            icon={<DismissRegular />}
            aria-label="关闭导航"
            onClick={onCloseDrawer}
          />
        ) : (
          <Tooltip content={collapsed ? '展开边栏 (Ctrl+B)' : '收起边栏 (Ctrl+B)'} relationship="label">
            <Button
              className="tb-rail__collapse"
              appearance="subtle"
              size="small"
              icon={collapsed ? <ChevronRightRegular /> : <ChevronLeftRegular />}
              aria-label={collapsed ? '展开边栏' : '收起边栏'}
              onClick={onToggleCollapse}
            />
          </Tooltip>
        )}
      </div>

      {collapsed && !isNarrow && (
        <div className="tb-rail__collapse-inline">
          <Tooltip content="展开边栏 (Ctrl+B)" relationship="label">
            <Button
              appearance="subtle"
              size="small"
              icon={<ChevronRightRegular />}
              aria-label="展开边栏"
              onClick={onToggleCollapse}
            />
          </Tooltip>
        </div>
      )}

      <div className="tb-rail__body">
        {groups.map((bucket) => (
          <div className="tb-rail__group" key={bucket.group}>
            <div className="tb-rail__group-label">{GROUP_LABELS[bucket.group]}</div>
            {bucket.tools.map((tool) => {
              const index = navIndex;
              navIndex += 1;
              return (
                <NavItem
                  key={tool.id}
                  tool={tool}
                  active={tool.id === activeId}
                  collapsed={collapsed && !isNarrow}
                  shortcutIndex={index}
                  onSelect={() => onNavigate(tool.id)}
                />
              );
            })}
          </div>
        ))}
      </div>

    </nav>
  );
}

interface NavItemProps {
  tool: ToolMeta;
  active: boolean;
  collapsed: boolean;
  shortcutIndex: number;
  onSelect: () => void;
}

function NavItem({ tool, active, collapsed, shortcutIndex, onSelect }: NavItemProps) {
  const Icon = tool.icon;
  const button = (
    <button
      type="button"
      className="tb-nav-item"
      data-tool-nav
      data-tool-id={tool.id}
      aria-current={active ? 'page' : undefined}
      onClick={onSelect}
    >
      <span className="tb-nav-item__indicator" aria-hidden="true" />
      <span className="tb-nav-item__icon" aria-hidden="true">
        <Icon />
      </span>
      <span className="tb-nav-item__label">{tool.title}</span>
    </button>
  );

  if (!collapsed) return button;

  return (
    <Tooltip
      content={`${tool.title} (Alt+${shortcutIndex + 1})`}
      relationship="label"
      positioning="after"
      withArrow
    >
      {button}
    </Tooltip>
  );
}
