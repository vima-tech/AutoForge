import React, { useState, useEffect, useCallback } from 'react';
import Icon from './Icon';
import Markdown from './Markdown';
import Callout from './Callout';
import {
  getCodeReviewSummary, generateCodeReviewSummary,
  getReleaseNotes, generateReleaseNotes,
} from '../services';

interface Props {
  crId: string;
  /** 当前 CR 是否有可分析的代码改动（无改动/失败/冲突态传 false，隐藏卡片）。 */
  enabled: boolean;
}

interface ReleaseNote { kind: string; headline: string; body: string }

const RN_CHIP: Record<string, string> = {
  feature: 'green', fix: 'red', improvement: 'blue', refactor: 'violet', chore: 'amber',
};

function parseNote(raw: string): ReleaseNote | null {
  const t = raw.trim();
  if (!t) return null;
  try {
    const j = JSON.parse(t.replace(/^```(json)?/i, '').replace(/```$/, '').trim());
    return { kind: String(j.kind ?? ''), headline: String(j.headline ?? ''), body: String(j.body ?? '') };
  } catch {
    return { kind: '', headline: '', body: t };
  }
}

/**
 * 审核辅助卡：可折叠（默认收起释放报告首屏空间，存在已生成内容或点击生成时自动展开）。
 */
export default function ReviewAssistCard({ crId, enabled }: Props) {
  const [review, setReview] = useState('');
  const [note, setNote] = useState<ReleaseNote | null>(null);
  const [open, setOpen] = useState(false);
  const [busyReview, setBusyReview] = useState(false);
  const [busyNote, setBusyNote] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    let alive = true;
    setReview(''); setNote(null); setErr(''); setOpen(false);
    Promise.all([
      getCodeReviewSummary(crId).catch(() => ''),
      getReleaseNotes(crId).catch(() => ''),
    ]).then(([r, n]) => {
      if (!alive) return;
      const parsed = parseNote(n || '');
      setReview(r || '');
      setNote(parsed);
      if ((r && r.trim()) || parsed) setOpen(true);
    });
    return () => { alive = false; };
  }, [crId]);

  useEffect(() => { if (enabled && crId) return load(); }, [load, enabled, crId]);

  if (!enabled || !crId) return null;

  const genReview = async () => {
    setOpen(true); setBusyReview(true); setErr('');
    try { setReview(await generateCodeReviewSummary(crId)); }
    catch (e) { setErr(String(e)); }
    finally { setBusyReview(false); }
  };
  const genNote = async () => {
    setOpen(true); setBusyNote(true); setErr('');
    try { setNote(parseNote(await generateReleaseNotes(crId))); }
    catch (e) { setErr(String(e)); }
    finally { setBusyNote(false); }
  };

  return (
    <div className="panel" style={{ margin: '12px 24px 0', overflow: 'hidden' }}>
      <button
        type="button"
        className="panel-head"
        onClick={() => setOpen(o => !o)}
        style={{ width: '100%', background: 'none', border: 'none', borderBottom: open ? '1px solid var(--border)' : 'none', display: 'flex', alignItems: 'center', gap: 8, padding: '11px 14px', cursor: 'pointer', textAlign: 'left' }}
      >
        <Icon name="search" size={16} style={{ color: 'var(--ember)' }} />
        <span style={{ fontWeight: 700, fontSize: 'var(--text-title)', color: 'var(--text)' }}>审核辅助</span>
        <span
          className="chip"
          style={{ fontSize: 'var(--text-micro)' }}
          title="由 AI 基于 diff 生成，仅供参考，请独立判断"
        >
          AI 生成
        </span>
        {(review || note) && (
          <span className="chip green" style={{ fontSize: 'var(--text-micro)' }}>已生成</span>
        )}
        <Icon
          name="chevron"
          size={14}
          style={{ marginLeft: 'auto', color: 'var(--text-3)', transform: open ? 'none' : 'rotate(-90deg)', transition: 'transform .15s' }}
        />
      </button>

      {open && (
        <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {err && <Callout tone="error">{err}</Callout>}

          {/* ① 代码预审摘要 */}
          <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="sec-kicker">代码预审摘要</span>
              <button className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={genReview} disabled={busyReview}>
                {busyReview && <Icon name="refresh" size={12} className="spin" />}
                {busyReview ? '生成中…' : review ? '重新生成' : '生成预审摘要'}
              </button>
            </div>
            {review
              ? <div style={{ fontSize: 'var(--text-control)', lineHeight: 'var(--leading-relaxed)', color: 'var(--text)' }}><Markdown md={review} /></div>
              : !busyReview && <div style={{ color: 'var(--text-3)', fontSize: 'var(--text-control)' }}>尚未生成。点击右上按钮，让 code_reviewer 角色基于本次 diff 生成预审摘要。</div>}
          </section>

          {/* ② 发布说明 */}
          <section style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="sec-kicker">发布说明</span>
              <button className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={genNote} disabled={busyNote}>
                {busyNote && <Icon name="refresh" size={12} className="spin" />}
                {busyNote ? '生成中…' : note ? '重新生成' : '生成发布说明'}
              </button>
            </div>
            {note
              ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {note.kind && <span className={`chip ${RN_CHIP[note.kind] ?? 'amber'}`} style={{ fontSize: 'var(--text-micro)' }}>{note.kind}</span>}
                    {note.headline && <span style={{ fontWeight: 600, color: 'var(--text)' }}>{note.headline}</span>}
                  </div>
                  {note.body && <div style={{ fontSize: 'var(--text-control)', lineHeight: 'var(--leading-relaxed)', color: 'var(--text-2)' }}><Markdown md={note.body} /></div>}
                </div>
              )
              : !busyNote && <div style={{ color: 'var(--text-3)', fontSize: 'var(--text-control)' }}>尚未生成。点击右上按钮，让 release_notes 角色生成面向用户的变更说明。</div>}
          </section>
        </div>
      )}
    </div>
  );
}
