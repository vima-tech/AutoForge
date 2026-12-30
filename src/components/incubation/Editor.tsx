import { useState } from 'react';
import type { Board, View, Group, RecordItem, Evidence, Pack } from '../../services/incubation';
import Modal from '../Modal';
import { apply, downstream, ids, kinds, names, outcomes, splitPack, uid } from './board';

const fields: Record<Group, Record<string, string>> = {
  items: {
    id: '需求编号',
    domain: '业务域',
    source: '原件位置或资料编号',
    scene: '场景编号 · 留空按需求分别验收',
    text: '需求与动作',
    ac: '可观察的验收结果',
    points: '多个验收点编号 · 可选',
    role: '验收岗位',
    version: '目标版本',
    environment: '目标软件环境',
    disposition: '缺口处理',
    entry: '入口与前置数据',
    negative: '异常、反例或限制',
    question: '待答问题 · 答复后清空',
    note: '有效决定、答复与依据',
    excluded: '排除理由 · 留空纳入范围',
  },
  packages: {
    id: '包编号',
    title: '可独立验证的交付结果',
    requirements: '负责的需求编号',
    joint: '仅联验的需求编号',
    points: '部分负责的验收点 · 需求编号#点编号',
    detail: '执行说明、规格与拆分理由',
    boundary: '责任边界与不做项',
    depends: '开工等待合并',
    verified: '开工等待软件验收',
    completion_depends: '仅完成时等待验收',
    site: '现场核对项',
    blocker: '原始风险',
    hold: '暂停原因 · 解决后清空',
    parent: '增量对应的原包',
  },
  sources: {
    id: '资料编号',
    kind: '类型',
    position: '原件、行号或对话出处',
    refs: '影响的需求或包编号',
    text: '原文或具体差异',
    supersedes: '替代的决定编号与条款',
    resolution: '已核对结论、适用范围和限制',
  },
};
const large = ['text', 'ac', 'note', 'detail', 'boundary', 'actual', 'resolution', 'question', 'negative'];
const evidenceFields = {
  point: '对应验收点',
  target: '需求或外部前置编号',
  kind: '核对范围',
  role: '岗位或复核角色',
  environment: '环境与数据准备',
  version: '验证版本',
  result: '人工结论',
  actual: '实测结果、证据位置、断点或不适用理由',
};
export type Edit =
  { group: Group; row: RecordItem; create?: boolean } | { group: 'evidence'; row: Evidence; create: true };
export function Editor({
  view,
  edit,
  save,
  busy,
  error,
  close,
}: {
  view: View;
  edit: Edit;
  save: (board: Board) => void;
  busy: boolean;
  error: string;
  close: () => void;
}) {
  const { row, group, create } = edit;
  const [data, setData] = useState<Record<string, unknown>>({ ...row });
  const [problem, setProblem] = useState('');
  const [remove, setRemove] = useState(false);
  const [split, setSplit] = useState(false);
  const [moved, setMoved] = useState<string[]>([]);
  const [left, setLeft] = useState(() => uid('P'));
  const [right, setRight] = useState(() => uid('P'));
  const board = view.board;
  const key = 'id' in row ? row.id : '';
  const linked = group === 'packages' && view.rows.some((v) => v.id === key && v.link);
  const locked = !create && 'locked' in row && row.locked;
  const [replacement, setReplacement] = useState('');
  const deps = group === 'packages' ? downstream(board.packages, key) : [];
  function submit() {
    if (group === 'evidence') {
      const entry = data as Evidence;
      save({
        ...board,
        evidence: [
          ...board.evidence,
          { ...entry, stamp: entry.kind === 'external' ? '' : view.stamps[entry.target] || '' },
        ],
      });
      return;
    }
    const item = Object.fromEntries(
      Object.entries(data).map(([k, v]) => [
        k,
        Array.isArray(row[k as keyof typeof row]) && typeof v === 'string' ? ids(v) : v,
      ]),
    ) as RecordItem;
    if (create && board[group].some((r) => r.id === item.id)) {
      setProblem('编号重复，请换一个编号');
      return;
    }
    if (split && group === 'packages') {
      try {
        save(splitPack(board, item as Pack, moved, left, right));
      } catch (e) {
        setProblem(String(e));
      }
      return;
    }
    if (remove && group === 'packages') {
      const original = row as Pack;
      const other = board.packages.find((p) => p.id === replacement && p.id !== key);
      if (replacement && !other) {
        setProblem('未找到承接包');
        return;
      }
      if (deps.length && !other) {
        setProblem('请先指定承接包或调整下游依赖');
        return;
      }
      const rewrite = (keys: string[]) => [...new Set(keys.map((k) => (k === key ? replacement : k)))];
      const combine = (a: string[], b: string[]) =>
        [...new Set([...a, ...b])].filter((k) => k !== key && k !== replacement);
      const packages = board.packages
        .filter((p) => p.id !== key)
        .map((p) => {
          if (p === other)
            return {
              ...p,
              requirements: combine(p.requirements, original.requirements),
              points: combine(p.points, original.points),
              joint: combine(p.joint, original.joint).filter(
                (k) => !p.requirements.includes(k) && !original.requirements.includes(k),
              ),
              depends: combine(p.depends, original.depends),
              verified: combine(p.verified, original.verified),
              completion_depends: combine(p.completion_depends, original.completion_depends),
              detail: [p.detail, original.detail, original.boundary].filter(Boolean).join('\n'),
              hold: [p.hold, original.hold].filter(Boolean).join('\n'),
              site: [p.site, original.site].filter(Boolean).join('\n'),
            };
          if (!deps.includes(p)) return p;
          return {
            ...p,
            depends: rewrite(p.depends),
            verified: rewrite(p.verified),
            completion_depends: rewrite(p.completion_depends),
            parent: p.parent === key ? replacement : p.parent,
          };
        });
      if (other?.status || other?.locked) {
        setProblem('请选择未锁定的候选承接包');
        return;
      }
      if (!other && board.sources.some((s) => s.refs.includes(key))) {
        setProblem('请先调整资料引用，或指定承接包');
        return;
      }
      save({ ...board, packages, sources: board.sources.map((s) => ({ ...s, refs: rewrite(s.refs) })) });
      return;
    }
    let next = apply(board, group, item);
    if ('source' in item)
      next = {
        ...next,
        sources: next.sources.map((s) =>
          s.id === item.source && !s.refs.includes(item.id) ? { ...s, refs: [...s.refs, item.id] } : s,
        ),
      };
    save(next);
  }
  const title = group === 'evidence' ? '记录验收' : (create ? '新增' : '编辑') + names[group];
  return (
    <Modal
      width="var(--measure)"
      title={title}
      busy={busy}
      onClose={close}
      footer={
        <>
          <span className="inc-warn" role="alert">
            {error || problem}
          </span>
          <button className="btn" onClick={close} disabled={busy}>
            取消
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={submit}>
            {remove ? '确认移除候选' : split ? '确认拆分' : '保存'}
          </button>
        </>
      }
    >
      <div className="inc-stack">
        {group === 'evidence' ? (
          <span>按当前场景和版本确认。模拟结果不能代替现场证据，环境重置请选择待核。原记录保留。</span>
        ) : (
          <span>
            多编号用逗号分隔。
            {linked ? '已发布范围只读，请另建增量。' : locked ? '已锁定，先解锁并保存。' : '保存仅更新项目资料。'}
          </span>
        )}
        {(group === 'packages' || group === 'items') && (
          <div className="inc-bar">
            <label>
              <input
                type="checkbox"
                checked={!!data.locked}
                onChange={(e) => setData({ ...data, locked: e.target.checked })}
              />
              锁定人工决定
            </label>
            {group === 'packages' && !!data.parent && (
              <label>
                <input
                  type="checkbox"
                  disabled={linked || locked}
                  checked={!!data.replaces}
                  onChange={(e) => setData({ ...data, replaces: e.target.checked })}
                />
                替代原包范围
              </label>
            )}
            {group === 'packages' && (
              <label>
                <input
                  type="checkbox"
                  checked={!!data.paused}
                  onChange={(e) => setData({ ...data, paused: e.target.checked })}
                />
                暂停并撤回合并批准
              </label>
            )}
            {group === 'packages' &&
              !linked &&
              !locked &&
              !create &&
              !data.status &&
              !remove &&
              (row as Pack).requirements.length > 1 && (
                <label>
                  <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} />
                  拆成两个候选
                </label>
              )}
            {group === 'packages' && !linked && !locked && !create && !data.status && !split && (
              <label>
                <input type="checkbox" checked={remove} onChange={(e) => setRemove(e.target.checked)} />
                移除或并入另一候选
              </label>
            )}
          </div>
        )}
        {deps.length > 0 && <div>影响下游 {deps.map((p) => p.id).join('、')}</div>}
        {split ? (
          <div className="field">
            <label>保留未选需求的包</label>
            <input value={left} onChange={(e) => setLeft(e.target.value.trim())} />
            <label>接收下列选中需求的包</label>
            <input value={right} onChange={(e) => setRight(e.target.value.trim())} />
            {(row as Pack).requirements.map((k) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={moved.includes(k)}
                  onChange={(e) => setMoved(e.target.checked ? [...moved, k] : moved.filter((x) => x !== k))}
                />
                {k} · {board.items.find((r) => r.id === k)?.text}
              </label>
            ))}
            <span>原编号停用，两个候选继承原有前置与说明。下游同时引用两包，保存后请逐项核对边界。</span>
          </div>
        ) : remove ? (
          <div className="field">
            <label>承接包编号 · 留空仅移除候选，保留需求与验收点</label>
            <input value={replacement} onChange={(e) => setReplacement(e.target.value.trim())} />
          </div>
        ) : (
          <div className="inc-grid">
            {Object.entries(group === 'evidence' ? evidenceFields : fields[group]).map(([k, title]) => {
              const props = {
                'aria-label': title,
                value: String(data[k] ?? ''),
                disabled:
                  linked ||
                  locked ||
                  (!create && k === 'id') ||
                  (!create &&
                    'kind' in row &&
                    ['已发接口', '用户决定'].includes(row.kind) &&
                    ['text', 'kind'].includes(k)),
                onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                  setData({ ...data, [k]: e.target.value }),
              };
              const points = board.items.find((r) => r.id === data.target)?.points || [];
              if (k === 'point' && (!points.length || data.kind === 'external')) return null;
              const options =
                k === 'point'
                  ? Object.fromEntries(points.map((p) => [p, p]))
                  : k === 'kind' && group === 'sources'
                    ? Object.fromEntries(
                        [
                          ...new Set([
                            String(data.kind),
                            '资料',
                            '用户决定',
                            'Agent 建议',
                            '已发接口',
                            '冲突',
                            '进度记录',
                            '学习版限制',
                          ]),
                        ].map((k) => [k, k]),
                      )
                    : k === 'disposition'
                      ? Object.fromEntries(
                          [
                            '',
                            '待验证',
                            '准备事项',
                            '已有覆盖',
                            '已有包',
                            '学习版',
                            '冲突',
                            '新增行为',
                            '缺陷',
                          ].map((s) => [s, s || '未分类']),
                        )
                      : k === 'result'
                        ? outcomes
                        : k === 'kind' && group === 'evidence'
                          ? kinds
                          : null;
              return (
                <div className={'field ' + (large.includes(k) || options ? 'full' : '')} key={k}>
                  <label>{title}</label>
                  {options ? (
                    <div className="seg inc-wrap">
                      {Object.entries(options).map(([key, t]) => (
                        <button
                          key={key}
                          className={data[k] === key ? 'on' : ''}
                          onClick={() => setData({ ...data, [k]: key })}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  ) : large.includes(k) ? (
                    <textarea rows={3} {...props} />
                  ) : (
                    <input {...props} />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
