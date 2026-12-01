import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Input } from '@fluentui/react-components';

export function DropZone({
  icon,
  title,
  hint,
  onClick,
  active,
  compact,
  actions,
  onDropFiles,
}: {
  icon: ReactNode;
  title: string;
  hint?: ReactNode;
  onClick?: () => void;
  active?: boolean;
  compact?: boolean;
  actions?: ReactNode;
  onDropFiles?: (files: File[]) => void;
}) {
  return (
    <div
      className={compact ? 'tb-dropzone tb-dropzone--compact' : 'tb-dropzone'}
      data-active={active ? 'true' : undefined}
      role="button"
      tabIndex={0}
      aria-label={title}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onClick?.();
        }
      }}
      onDragOver={(event) => {
        if (!onDropFiles) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(event) => {
        if (!onDropFiles) return;
        event.preventDefault();
        const files = Array.from(event.dataTransfer.files);
        if (files.length > 0) onDropFiles(files);
      }}
    >
      <span className="tb-dropzone__icon" aria-hidden="true">
        {icon}
      </span>
      <div className="tb-stack" style={{ gap: 4, alignItems: compact ? 'flex-start' : 'center' }}>
        <span className="tb-dropzone__title">{title}</span>
        {hint && <span className="tb-dropzone__hint">{hint}</span>}
      </div>
      {actions && (
        <div className="tb-row" onClick={(event) => event.stopPropagation()}>
          {actions}
        </div>
      )}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  text,
  actions,
}: {
  icon: ReactNode;
  title: string;
  text: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="tb-empty">
      <span className="tb-empty__icon" aria-hidden="true">
        {icon}
      </span>
      <h2 className="tb-empty__title">{title}</h2>
      <p className="tb-empty__text">{text}</p>
      {actions && <div className="tb-empty__actions">{actions}</div>}
    </div>
  );
}

export type BadgeTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span className="tb-badge" data-tone={tone}>
      {children}
    </span>
  );
}

export function Metrics({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <div className="tb-metrics" role="list">
      {items.map((item) => (
        <div className="tb-metric" role="listitem" key={item.label}>
          <span className="tb-metric__value">{item.value}</span>
          <span className="tb-metric__label">{item.label}</span>
        </div>
      ))}
    </div>
  );
}

export function Notice({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'neutral';
  children: ReactNode;
}) {
  return (
    <div className="tb-notice" data-tone={tone} role={tone === 'danger' ? 'alert' : undefined}>
      <div>{children}</div>
    </div>
  );
}

export function SettingsCard({
  title,
  description,
  action,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** 标题行右侧的控件，例如分段切换 */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="tb-settings__card">
      <div className="tb-settings__card-head">
        <div className="tb-settings__card-title">{title}</div>
        {action}
      </div>
      {description && <div className="tb-settings__card-desc">{description}</div>}
      {children}
    </section>
  );
}

export function SettingsRow({
  label,
  hint,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="tb-settings__row">
      <span className="tb-settings__label">
        <span className="tb-settings__label-main">{label}</span>
        {hint && <span className="tb-settings__label-hint">{hint}</span>}
      </span>
      <span className="tb-settings__control">{children}</span>
    </div>
  );
}

export function ProgressBar({
  value,
  label,
  detail,
}: {
  value: number;
  label: string;
  detail?: string;
}) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div className="tb-progress">
      <div className="tb-progress__head">
        <span>{label}</span>
        {detail && <span>{detail}</span>}
      </div>
      <div
        className="tb-progress__bar"
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.round(clamped)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="tb-progress__fill" style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}

/**
 * 数值输入框：允许删空，失焦时才回落。
 *
 * 直接用 Fluent Input + `Number(value) || 兜底` 有个通病：用户删到空，
 * `Number('')` 是 0，`|| 兜底` 立刻回填，导致没法手动输入目标大小。
 * 这里把「编辑中的字符串」与「对外的数值」分开：
 *   - 编辑态保留原始文本，空就是空
 *   - blur 时若仍为空，回落到最近一次有效值（初始取 defaultValue）
 *   - 输入合法就即时上抛，不必等 blur
 *
 * 上下微调按钮由全局 CSS 去掉（见 components.css 的 input[type='number']）。
 */
export function NumberField({
  value,
  onCommit,
  defaultValue,
  min,
  max,
  placeholder,
  invalidHint,
  contentAfter,
  width,
  ariaLabel,
  onEmptyChange,
}: {
  value: number;
  /** 用户输入合法值时上抛（钳制后） */
  onCommit: (next: number) => void;
  /** 从未输入过时 blur 空值回落到这里 */
  defaultValue: number;
  min?: number;
  max?: number;
  /** 为空时的红字提示；给了才会描红 */
  placeholder?: string;
  /** 供读屏与 aria-invalid 使用的说明 */
  invalidHint?: string;
  contentAfter?: ReactElement | null;
  width?: number;
  ariaLabel?: string;
  /** 空值状态变化时通知宿主（压缩页据此暂停目标体积计算） */
  onEmptyChange?: (empty: boolean) => void;
}) {
  // 受控文本：null 表示跟随外部 value
  const [draft, setDraft] = useState<string | null>(null);
  const lastValid = useRef(value);

  // 外部值变化（例如切模式、预设按钮）时丢弃草稿
  useEffect(() => {
    if (draft === null) lastValid.current = value;
  }, [value, draft]);

  const clamp = useCallback(
    (n: number) => {
      let next = n;
      if (typeof min === 'number') next = Math.max(min, next);
      if (typeof max === 'number') next = Math.min(max, next);
      return next;
    },
    [min, max],
  );

  const text = draft ?? String(value);
  const isEmpty = text.trim() === '';

  const handleChange = (_: unknown, data: { value: string }) => {
    const raw = data.value;
    setDraft(raw);
    if (raw.trim() === '') {
      onEmptyChange?.(true);
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    onEmptyChange?.(false);
    const next = clamp(parsed);
    lastValid.current = next;
    onCommit(next);
  };

  const handleBlur = () => {
    if (text.trim() === '') {
      // 空着离开：回落到最近一次有效值
      const restored = clamp(lastValid.current || defaultValue);
      lastValid.current = restored;
      onCommit(restored);
      onEmptyChange?.(false);
    }
    setDraft(null);
  };

  return (
    <Input
      type="number"
      className={isEmpty && placeholder ? 'tb-number tb-number--empty' : 'tb-number'}
      min={min}
      max={max}
      value={text}
      placeholder={placeholder}
      aria-label={ariaLabel}
      aria-invalid={isEmpty && placeholder ? true : undefined}
      title={isEmpty && invalidHint ? invalidHint : undefined}
      contentAfter={contentAfter}
      onChange={handleChange}
      onBlur={handleBlur}
      style={width ? { width } : undefined}
    />
  );
}
