import { useState } from 'react';
import Modal from './Modal';
import { submitIssue, writeWorkspaceFile, type Project } from '../services';

export interface OutputDraft {
  projectId: string;
  source: string;
  label: string;
  title: string;
  body: string;
  acceptance: string;
  mode: 'doc' | 'issue';
}
// 未提交的内容只在本次应用会话中保留，使用稳定的项目及来源标识区分。
const drafts = new Map<string, OutputDraft>();
const key = (d: OutputDraft) => JSON.stringify([d.projectId, d.source]);
export const pendingOutputs = () => Array.from(drafts.values());
export function outputFrom(
  projectId: string,
  source: string,
  label: string,
  text: string,
  mode: OutputDraft['mode'] = 'doc'
): OutputDraft {
  const draft = {
    projectId,
    source,
    label,
    title: text
      .trim()
      .split('\n')[0]
      .replace(/^#+\s*/, '')
      .slice(0, 60),
    body: text,
    acceptance: '',
    mode,
  };
  return drafts.get(key(draft)) ?? draft;
}
export default function ProjectOutput({
  project,
  initial,
  onClose,
  onSaved,
}: {
  project: Project;
  initial: OutputDraft;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const doc = draft.mode === 'doc';
  function change(values: Partial<OutputDraft>) {
    const next = { ...draft, ...values };
    setDraft(next);
    drafts.set(key(next), next);
  }
  async function apply() {
    if (busy || project.id !== draft.projectId) return;
    const text =
      draft.body.trim() +
      (draft.acceptance.trim() ? '\n\n## 验收条件\n' + draft.acceptance.trim() : '') +
      '\n\n来源　' +
      draft.label +
      ' · ' +
      draft.source;
    setBusy(true);
    try {
      let message;
      if (doc) {
        const path = 'docs/decision-' + crypto.randomUUID() + '.md';
        await writeWorkspaceFile(project.id, path, '# ' + draft.title.trim() + '\n\n' + text);
        message = '已保存到 ' + project.name + ' · ' + path;
      } else {
        const issue = await submitIssue({
          project_id: project.id,
          title: draft.title.trim(),
          description: text,
          mode: 'flow',
          source_type: draft.source.startsWith('conversation:') ? 'conversation' : 'workspace',
          source_ref: draft.source,
        });
        message = '需求已提交分析 · ' + issue.id.slice(0, 8) + ' · 可在「需求」查看';
      }
      drafts.delete(key(draft));
      onSaved(message);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={project.name + ' · 核对产物'}
      onClose={() => {
        drafts.set(key(draft), draft);
        onClose();
      }}
      busy={busy}
      width={720}
      footer={
        <>
          <button
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => {
              drafts.delete(key(draft));
              onClose();
            }}
          >
            放弃草稿
          </button>
          <button
            className="btn btn-primary"
            disabled={busy || !draft.title.trim() || !draft.body.trim()}
            onClick={apply}
          >
            {doc ? '确认保存文档' : '确认提交分析'}
          </button>
        </>
      }
    >
      <div className="lc-stack">
        <small>
          来源 · {draft.label} · {draft.source}
        </small>
        <div className="seg">
          <button className={doc ? 'on' : ''} onClick={() => change({ mode: 'doc' })}>
            保存文档
          </button>
          <button className={!doc ? 'on' : ''} onClick={() => change({ mode: 'issue' })}>
            转为需求
          </button>
        </div>
        <label className="field">
          标题
          <input value={draft.title} onChange={(e) => change({ title: e.target.value })} />
        </label>
        <label className="field">
          结论与范围
          <textarea rows={9} value={draft.body} onChange={(e) => change({ body: e.target.value })} />
        </label>
        <label className="field">
          验收条件
          <textarea
            rows={3}
            value={draft.acceptance}
            onChange={(e) => change({ acceptance: e.target.value })}
          />
        </label>
        <small>
          {doc ? '新增工作区文档，不修改生效规格。' : '进入普通需求分析和审核，不直接编码。'}
          关闭后可在会议室找回本次会话草稿。
        </small>
        {error && <div role="alert">{error}</div>}
      </div>
    </Modal>
  );
}
