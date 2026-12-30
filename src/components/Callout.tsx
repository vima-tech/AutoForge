import React from 'react';
import Icon from './Icon';

export type CalloutTone = 'info' | 'success' | 'warn' | 'error' | 'ember';

const TONE_ICON: Record<CalloutTone, string> = {
  info: 'alert',
  success: 'check',
  warn: 'alert',
  error: 'alert',
  ember: 'zap',
};

export interface CalloutProps {
  tone?: CalloutTone;
  icon?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  style?: React.CSSProperties;
}

export default function Callout({ tone = 'info', icon, children, action, style }: CalloutProps) {
  return (
    <div className={`callout ${tone}`} style={style}>
      <Icon name={icon ?? TONE_ICON[tone]} size={15} />
      <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
      {action && <div style={{ flexShrink: 0 }}>{action}</div>}
    </div>
  );
}
