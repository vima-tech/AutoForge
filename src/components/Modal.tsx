import React, { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';

// Module-level modal stack so Escape only dismisses the top-most open modal.
const modalStack: string[] = [];

export interface ModalProps {
  title?: React.ReactNode;
  icon?: string;
  iconTone?: 'ember' | 'red' | 'amber' | 'blue' | 'green';
  onClose: () => void;
  /** Disables close (Esc / ✕) while an async submission is running. */
  busy?: boolean;
  /** Width of the modal card (default 520px). */
  width?: number | string;
  /** Extra header controls rendered between title and ✕ button. */
  headerExtra?: React.ReactNode;
  /** Footer actions (rendered inside .modal-foot when provided). */
  footer?: React.ReactNode;
  /** Optional custom z-index (defaults to var(--z-modal)). */
  zIndex?: number | string;
  /** Remove default body padding when embedding full-bleed views (e.g. IntakePanel). */
  noBodyPadding?: boolean;
  children: React.ReactNode;
}

const ICON_TONE: Record<NonNullable<ModalProps['iconTone']>, { bg: string; color: string }> = {
  ember: { bg: 'var(--ember-tint)', color: 'var(--ember-text)' },
  red:   { bg: 'var(--red-tint)',   color: 'var(--red-text)' },
  amber: { bg: 'var(--amber-tint)', color: 'var(--amber-text)' },
  blue:  { bg: 'var(--blue-tint)',  color: 'var(--blue-text)' },
  green: { bg: 'var(--green-tint)', color: 'var(--green-text)' },
};

/**
 * 统一模态框原语（遵循 DESIGN.md）：
 * - Portal 到 .os-window（保障 --win-gutter 与 --win-radius 在未最大化/最大化下均正确）
 * - 禁止点击遮罩关闭，仅通过右上角 ✕ 按钮与 Esc 键关闭
 * - 维护全局模态栈，嵌套弹层按栈顶顺序消费 Esc；若下拉框 .csel-pop 展开则先让下拉关闭
 */
export default function Modal({
  title,
  icon,
  iconTone = 'ember',
  onClose,
  busy = false,
  width = 520,
  headerExtra,
  footer,
  zIndex,
  noBodyPadding = false,
  children,
}: ModalProps) {
  const id = useId();

  useEffect(() => {
    modalStack.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busy) return;
      if (modalStack[modalStack.length - 1] !== id) return;
      // Let an open Select listbox consume Escape first.
      if (document.querySelector('.csel-pop')) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      const idx = modalStack.lastIndexOf(id);
      if (idx >= 0) modalStack.splice(idx, 1);
      window.removeEventListener('keydown', onKey);
    };
  }, [id, busy, onClose]);

  const host = typeof document !== 'undefined'
    ? (document.querySelector('.os-window') ?? document.body)
    : null;
  if (!host) return null;

  const tone = ICON_TONE[iconTone];

  return createPortal(
    <div className="modal-mask" role="dialog" aria-modal="true" style={zIndex !== undefined ? { zIndex } : undefined}>
      <div className="modal-card rise" style={{ width: typeof width === 'number' ? `min(${width}px, 100%)` : width }}>
        {(title !== undefined || headerExtra) && (
          <div className="modal-head">
            {icon && (
              <div style={{ width: 30, height: 30, borderRadius: 8, background: tone.bg, color: tone.color, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                <Icon name={icon} size={15} />
              </div>
            )}
            {title !== undefined && <div className="modal-title" style={{ flex: 1 }}>{title}</div>}
            {headerExtra}
            <button className="icon-btn" onClick={onClose} disabled={busy} title="关闭 (Esc)" aria-label="关闭">
              <Icon name="x" size={16} />
            </button>
          </div>
        )}
        <div
          className="modal-body scroll"
          style={noBodyPadding ? { padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' } : undefined}
        >
          {children}
        </div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    host,
  );
}

export interface ConfirmDialogProps {
  title?: string;
  message: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title = '确认操作',
  message,
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = true,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Modal
      title={title}
      icon={danger ? 'alert' : 'check'}
      iconTone={danger ? 'red' : 'ember'}
      width={420}
      busy={busy}
      onClose={onCancel}
      footer={
        <>
          <button className="btn btn-sm btn-ghost" onClick={onCancel} disabled={busy}>{cancelLabel}</button>
          <button className={'btn btn-sm ' + (danger ? 'btn-danger' : 'btn-primary')} onClick={onConfirm} disabled={busy}>
            {busy ? '处理中…' : confirmLabel}
          </button>
        </>
      }
    >
      <div style={{ fontSize: 'var(--text-body)', color: 'var(--text-2)', lineHeight: 'var(--leading-relaxed)' }}>
        {message}
      </div>
    </Modal>
  );
}
