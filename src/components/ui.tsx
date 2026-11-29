import type { ReactNode } from 'react';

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
