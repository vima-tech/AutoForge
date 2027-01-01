import { useEffect, useMemo, useState } from 'react';
import Reading from './Reading';
import type { ReadingMode } from './guide';
import { incubation, type Project, type BlueprintDraftSummary } from '../../services';
import {
  requirement,
  pack,
  source,
  evidence,
  type Group,
  type RecordItem,
  type Board,
  type View,
  type Preview,
  type Receipt,
  type Pack,
  type Selection,
} from '../../services/incubation';
import Modal from '../Modal';
import Icon from '../Icon';
import { ComparePanel, ImportPanel } from './ImportPanel';
import { Editor, type Edit } from './Editor';
import { apply, downstream, kinds, label, names, outcomes, propose, ready, stats, uid } from './board';

type Props = {
  project: Project;
  mode: 'project' | ReadingMode;
  setMode: (mode: 'project' | ReadingMode) => void;
  drafts: BlueprintDraftSummary[];
  onDraft: (id: string) => void;
  onOpenAudit?: (pid: string, issue: string) => void;
  onOpenDelivery?: (pid: string) => void;
};
type Comparison = { preview: Preview; all: boolean; title: string };
const steps = ['资料与需求', '拆包与核对', '提交与跟踪'];
const ratio = (n: number, total: number) => (total ? n + '/' + total : '暂无适用项');
const status: Record<string, string> = {
  pending_analysis: '等待分析',
  analysis_failed: '分析失败',
  pending_issue_review: '需求审核',
  pending_execution: '等待执行',
  executing: '执行中',
  pending_code_review: '代码审核',
  pending_merge: '待合并',
  merge_ready: '等待落地',
  merge_testing: '合并测试中',
  merged: '已合并',
  rejected: '已拒绝',
  execution_failed: '执行失败',
  merge_failed: '合并失败',
  merge_conflict: '合并冲突',
  reverted: '已回退',
  deferred: '暂缓',
};

export default function ProjectIncubator({ project, onOpenAudit, onOpenDelivery, mode, setMode, drafts, onDraft }: Props) {
  const pid = project.id;
  const [view, setView] = useState<View>();
  const [step, setStep] = useState(0);
  const [group, setGroup] = useState<Group>('items');
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(60);
  const [active, setActive] = useState('');
  const [scope, setScope] = useState<string[]>([]);
  const [picked, setPicked] = useState<Selection[]>([]);
  const [edit, setEdit] = useState<Edit>();
  const [diff, setDiff] = useState<Comparison>();
  const [confirm, setConfirm] = useState(false);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [snapshot, setSnapshot] = useState(false);
  const [handoff, setHandoff] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [showImport, setShowImport] = useState(true);
  const modal = !!edit || !!diff || confirm || !!handoff;
  const summary = useMemo(() => (view ? stats(view) : null), [view]);
  const rows = useMemo(() => new Map(view?.rows.map((r) => [r.id, r])), [view]);
  useEffect(() => {
    let current = true;
    if (busy || modal) return;
    const fetch = () =>
      incubation
        .get(pid)
        .then((v) => {
          if (current) setView(v);
        })
        .catch((e) => {
          if (current) setError(String(e));
        });
    if (!view) void fetch();
    const timer = window.setInterval(() => {
      if (!document.hidden) void fetch();
    }, 12000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [pid, busy, modal, !!view]);
  useEffect(() => {
    setLimit(60);
  }, [query, group, step, filter]);
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await task();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const refresh = async () => {
    setView(await incubation.get(pid));
  };
  if (!view || !summary)
    return (
      <div className="empty-compact">
        {error || '正在读取项目资料…'}
        {error && (
          <button className="btn" onClick={() => run(refresh)}>
            重试
          </button>
        )}
      </div>
    );
  const { board, revision, checks } = view;
  if (mode !== 'project' && !modal) {
    return <Reading project={project} view={view} mode={mode} switchMode={setMode}
      busy={busy} error={error} refresh={() => run(refresh)}
      drafts={drafts} onDraft={onDraft}
      inspect={(group, id) => {
        go(group, id, !id || group === 'sources' ? 0 : 1);
        setShowImport(!id);
        setMode('project');
      }} />;
  }
  const { owners } = summary;
  const tabs: Group[] =
    step === 0
      ? ['items', 'sources', 'packages']
      : step === 1
        ? ['items', 'packages', 'sources']
        : ['packages', 'items', 'sources'];
  const bucket = (r: RecordItem) => {
    if ('requirements' in r) {
      const v = rows.get(r.id);
      if (v?.link) return v.link.status && (!v.link.review_cr || v.link.cr_status) ? '已关联' : '关联异常';
      return r.status
        ? '存量'
        : ready(v)
          ? '可提交'
          : v?.reasons.some((s) => s.startsWith('等待'))
            ? '等待'
            : '待核';
    }
    if ('ac' in r)
      return r.excluded
        ? '排除'
        : r.question
          ? '待答复'
          : r.disposition || (!owners.has(r.id) ? '未分配' : owners.get(r.id)!.length > 1 ? '跨包' : '已分配');
    return r.kind;
  };
  const all: RecordItem[] = board[group];
  const buckets = [...new Set(all.map(bucket))];
  const visible = all.filter(
    (r) =>
      (!filter || bucket(r) === filter) &&
      (!query || JSON.stringify(r).toLowerCase().includes(query.toLowerCase())),
  );
  const current = visible.find((r) => r.id === active) || visible[0];
  const key = current?.id || '';
  const verdict = rows.get(key);
  const selection = step === 2 ? picked.map((v) => v.id) : scope;
  const hidden = selection.filter((id) => !visible.some((r) => r.id === id));
  const valid = picked.filter((s) => ready(rows.get(s.id)) && rows.get(s.id)?.stamp === s.stamp);
  const selectable = (r: RecordItem) =>
    step === 2
      ? group === 'packages' && ready(rows.get(r.id))
      : step === 1 && ('ac' in r ? !r.locked && !r.excluded : 'refs' in r);
  function select(list: string[], add: boolean) {
    if (step === 2)
      setPicked((previous) => [
        ...previous.filter((s) => !list.includes(s.id)),
        ...(add ? list.map((id) => ({ id, stamp: rows.get(id)!.stamp })) : []),
      ]);
    else setScope((previous) => [...previous.filter((id) => !list.includes(id)), ...(add ? list : [])]);
  }
  function go(group: Group, id = '', index = step) {
    setGroup(group);
    setFilter('');
    setQuery('');
    setActive(id);
    setStep(index);
    const pos = board[group].findIndex((r) => r.id === id);
    setLimit(Math.max(60, pos + 1));
  }
  const close = () => {
    setError('');
    setDiff(undefined);
    setEdit(undefined);
    setConfirm(false);
    setSnapshot(false);
    setHandoff('');
  };
  const preview = (data: Preview) => setDiff({ preview: data, title: '导入预览', all: true });
  const compare = (board: Board, title: string) =>
    setDiff({ preview: { board, counts: [], notices: [] }, title, all: false });
  const save = (next: Board) =>
    run(async () => {
      try {
        const saved = await incubation.save(pid, revision, next);
        setView(saved);
        if (diff?.all) setShowImport(false);
        if (diff) {
          const handled = new Set([
            ...next.packages
              .filter((p) => !board.packages.some((q) => q.id === p.id))
              .flatMap((p) => p.requirements),
            ...next.items.filter((r) => r.question).map((r) => r.id),
            ...next.items.map((r) => r.source),
          ]);
          setScope((previous) => previous.filter((id) => !handled.has(id)));
        }
        close();
        setMessage('已保存版本 ' + saved.revision + '，未发单');
      } catch (e) {
        if (!String(e).includes('版本已更新')) throw e;
        const latest = await incubation.get(pid);
        const changes: Board = { items: [], packages: [], sources: [], evidence: [] };
        for (const k of ['items', 'packages', 'sources'] as const) {
          const previous = new Map(board[k].map((x) => [x.id, JSON.stringify(x)]));
          for (const x of next[k])
            if (previous.get(x.id) !== JSON.stringify(x)) (changes[k] as RecordItem[]).push(x);
        }
        if (edit?.group === 'evidence' || board.packages.some((p) => !next.packages.some((q) => p.id === q.id))) {
          setError('已有新版本，不能自动合并验收、拆合或删除。请保留输入并重新核对最新内容。');
          return;
        }
        setView(latest);
        setEdit(undefined);
        compare(changes, '另一个窗口已保存 · 重新核对本地修改');
      }
    });
  const suggest = () =>
    run(async () => {
      const result = await incubation.propose(pid, revision, scope);
      const fresh = await incubation.get(pid);
      setView(fresh);
      compare(
        propose(board, result),
        fresh.revision === revision ? '候选与追问 · 核对后采纳' : '生成期间资料已更新 · 核对差异',
      );
    });
  const publish = () =>
    run(async () => {
      const result = await incubation.publish(pid, valid);
      setReceipts(result);
      setPicked([]);
      setConfirm(false);
      await refresh();
    });
  const create = (p: Pack) => setEdit({ row: p, group: 'packages', create: true });
  function generate() {
    const groups = new Map<string, string[]>();
    for (const r of board.items)
      if (
        scope.includes(r.id) &&
        !r.excluded &&
        !r.locked &&
        !owners.has(r.id) &&
        !r.question &&
        (!r.disposition || ['新增行为', '缺陷'].includes(r.disposition))
      ) {
        const key = r.domain || r.scene || r.id;
        groups.set(key, [...(groups.get(key) || []), r.id]);
      }
    if (!groups.size) {
      setError('所选需求均已有责任包，需补缺时请从原包新增增量');
      return;
    }
    compare(
      {
        items: [],
        sources: [],
        evidence: [],
        packages: [...groups].map(([k, requirements]) => ({ ...pack, id: uid('P'), title: k, requirements })),
      },
      '按业务域拟包 · 可在保存后调整',
    );
  }
  const related = board.packages.filter((p) => p.requirements.includes(key) || p.joint.includes(key));
  const refs = board.sources.filter((s) => s.refs.includes(key));
  const evidenceFor = board.evidence.filter((e) => e.target === key);
  const review = (target = key, kind = 'software') => {
    const item = board.items.find((r) => r.id === target);
    setEdit({
      group: 'evidence',
      row: {
        ...evidence,
        kind,
        target,
        stamp: view?.stamps[target] || '',
        role: item?.role || '',
        version: item?.version || '',
        environment: kind === 'software' ? item?.environment || '' : '',
        point: item?.points[0] || '',
      },
      create: true,
    });
  };
  const jump = (id: string) => {
    const k = tabs.find((g) => board[g].some((r) => r.id === id));
    return k ? (
      <button className="btn btn-sm" key={id} onClick={() => go(k, id)}>
        {id}
      </button>
    ) : (
      <span key={id} className="chip amber">
        {id} 待核
      </span>
    );
  };
  const exportData = () =>
    setHandoff(
      JSON.stringify(
        {
          project: project.name,
          revision,
          授权: '仅交接。不得据此开工、发布或部署。',
          packages: view!.rows.map((v) => ({ ...v, package: board.packages.find((p) => p.id === v.id) })),
          items: board.items,
          evidence: board.evidence,
          checks,
          sources: board.sources,
        },
        null,
        2,
      ),
    );
  return (
    <div className="inc-stack inc-board">
      <div className="inc-bar">
        <div className="seg">
          {steps.map((s, i) => (
            <button
              key={s}
              className={step === i ? 'on' : ''}
              onClick={() => go(i === 2 ? 'packages' : 'items', '', i)}
            >
              {i + 1} · {s}
            </button>
          ))}
        </div>
        <span>版本 {revision}</span>
        <button className="btn btn-sm" disabled={busy} onClick={() => run(refresh)}>
          <Icon name="refresh" size={14} />
          刷新
        </button>
        <button className="btn btn-sm inc-end" onClick={exportData}>
          查看交接
        </button>
        {step === 0 && (
          <button className="btn btn-sm" onClick={() => setShowImport(!showImport)}>
            {showImport ? '收起导入' : '导入资料'}
          </button>
        )}
        {step === 1 && (
          <>
            <button className="btn btn-sm" disabled={!scope.length || busy} onClick={generate}>
              按业务域拟包
            </button>
            <button
              className={'btn ' + (!modal ? 'btn-primary' : '')}
              disabled={!scope.length || busy}
              onClick={suggest}
            >
              {busy ? '处理中…' : 'AI 生成候选包'}
            </button>
          </>
        )}
        {step === 2 && (
          <>
            <button className="btn btn-sm" onClick={() => onOpenDelivery?.(pid)}>
              交付流水线
            </button>
            <button
              className={'btn ' + (!modal ? 'btn-primary' : '')}
              disabled={!valid.length || busy}
              onClick={() => setConfirm(true)}
            >
              提交所选 {valid.length} 包
            </button>
          </>
        )}
      </div>
      <div className="inc-metrics panel">
        <div>
          <span>需求覆盖</span>
          <strong>{ratio(summary.covered, summary.confirmed.length)}</strong>
          <span>
            排除 {summary.excluded} · 待答复 {summary.waiting}
          </span>
        </div>
        <div>
          <span>场景通过</span>
          <strong>{ratio(summary.pass, summary.scenes)}</strong>
          <span>
            未通过 {summary.failed} · 待核 {summary.scenes - summary.pass - summary.failed}
          </span>
        </div>
        <div>
          <span>存量完成包 / 全部包</span>
          <strong>{ratio(summary.done, board.packages.length)}</strong>
          <span>
            完成涉及 {summary.doneCount} 条 · 其他存量涉及 {summary.ongoing} 条
          </span>
        </div>
        <div>
          <span>本轮可提交</span>
          <strong>{view.rows.filter(ready).length} 包</strong>
          <span>
            已关联 {view.rows.filter((v) => v.link).length} · 已合并{' '}
            {view.rows.filter((v) => v.link?.cr_status === 'merged').length}
          </span>
        </div>
      </div>
      {!modal && (error || message) && (
        <div role="status" className={error ? 'inc-warn' : ''}>
          {error || message}
        </div>
      )}
      {step === 0 && showImport && <ImportPanel pid={pid} onPreview={preview} />}
      {step === 2 && receipts.length > 0 && (
        <div className="inc-stack panel inc-pad">
          {receipts.map((r) => (
            <div key={r.id}>
              {r.id} · {r.result} {r.note}{' '}
              {r.issue_id && (
                <button className="btn btn-sm" onClick={() => onOpenAudit?.(pid, r.issue_id!)}>
                  原单 {r.issue_id}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="inc-bar">
        <div className="seg">
          {tabs.map((k) => (
            <button key={k} className={k === group ? 'on' : ''} onClick={() => go(k)}>
              {names[k]} {board[k].length}
            </button>
          ))}
        </div>
        <div className="field">
          <input
            aria-label="筛选"
            placeholder="搜索编号、入口或原文"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {step < 2 && (
          <button
            className="btn btn-sm"
            onClick={() =>
              group === 'packages'
                ? create({
                    ...pack,
                    id: uid('P'),
                    requirements: scope.filter((k) => board.items.some((r) => r.id === k)),
                  })
                : setEdit({
                    group,
                    create: true,
                    row: group === 'items' ? { ...requirement, id: uid('R') } : { ...source, id: uid('S') },
                  })
            }
          >
            <Icon name="plus" size={14} />
            新增{names[group]}
          </button>
        )}
        {step === 2 && (
          <button className="btn btn-sm" onClick={() => review('', 'external')}>
            记录外部前置
          </button>
        )}
        {step > 0 && (
          <>
            <button
              className="btn btn-sm inc-end"
              onClick={() =>
                select(
                  visible.filter(selectable).map((r) => r.id),
                  true,
                )
              }
            >
              全选当前可选项
            </button>
            <button className="btn btn-sm" disabled={!selection.length} onClick={() => select(selection, false)}>
              清空 {selection.length}
            </button>
          </>
        )}
      </div>
      <div className="inc-bar">
        {['', ...buckets].map((k) => (
          <button
            key={k}
            className={'btn btn-sm ' + (filter === k ? 'btn-accent' : '')}
            onClick={() => setFilter(k)}
          >
            {k || '全部'} {k ? all.filter((r) => bucket(r) === k).length : all.length}
          </button>
        ))}
        {hidden.length > 0 && (
          <details>
            <summary>隐藏选择 {hidden.length}</summary>
            {hidden.map((id) => (
              <button className="btn btn-sm" key={id} onClick={() => select([id], false)}>
                移除 {id}
              </button>
            ))}
          </details>
        )}
        {step === 2 && valid.length < picked.length && (
          <span className="inc-warn">{picked.length - valid.length} 包已变化，需取消后重新勾选</span>
        )}
      </div>
      {!current ? (
        <div className="empty-compact">
          {all.length ? '没有匹配的记录' : '暂无' + names[group] + '，请先导入或手工新增。'}
        </div>
      ) : (
        <div className="inc-split">
          <div className="panel inc-list">
            <table className="data-table">
              <thead>
                <tr>
                  <th>编号</th>
                  <th>
                    {names[group]} · {visible.length}
                  </th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {visible.slice(0, Math.max(limit, visible.findIndex(r => r.id === active) + 1)).map((r) => {
                  const v = rows.get(r.id);
                  const state = v?.link?.cr_status || v?.link?.status || '';
                  return (
                    <tr key={r.id} className={r.id === key ? 'on' : ''} onClick={() => setActive(r.id)}>
                      <td>
                        {selectable(r) && (
                          <input
                            aria-label={'选择 ' + r.id}
                            type="checkbox"
                            checked={selection.includes(r.id)}
                            onChange={(e) => select([r.id], e.target.checked)}
                          />
                        )}
                        <button className="inc-id" onClick={() => setActive(r.id)}>
                          {r.id}
                        </button>
                      </td>
                      <td>
                        <div className="inc-clip">{label(r)}</div>
                        <span className="inc-clip">
                          {'ac' in r
                            ? r.scene || r.domain
                            : 'refs' in r
                              ? r.refs.join('、')
                              : v?.reasons[0] || r.requirements.join('、')}
                        </span>
                      </td>
                      <td>
                        <span className="chip">
                          {status[state] || state || ('requirements' in r && r.status) || bucket(r)}
                        </span>
                        {'locked' in r && r.locked && ' · 已锁'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {limit < visible.length && (
              <button className="btn" onClick={() => setLimit(limit + 100)}>
                显示更多
              </button>
            )}
          </div>
          <aside className="panel inc-pad inc-stack inc-detail" key={key}>
            <div className="inc-bar">
              <strong>{key}</strong>
              <span>{bucket(current)}</span>
              <button className="btn btn-sm inc-end" onClick={() => setEdit({ group, row: current })}>
                <Icon name="edit" size={13} />
                编辑
              </button>
            </div>
            <div className="inc-text">{label(current)}</div>
            {'requirements' in current && verdict && (
              <>
                {verdict.changed && (
                  <span className="inc-warn">原始提交快照未改动，新资料有差异，请核对后另建增量。</span>
                )}
                {verdict.link && (
                  <>
                    <span>
                      原单 {verdict.link.issue_id} · 分析任务 {verdict.link.job_status || '未调度或已结束'}
                    </span>
                    <div className="inc-bar">
                      <button className="btn btn-sm" onClick={() => onOpenAudit?.(pid, verdict.link!.issue_id)}>
                        打开原单审核
                      </button>
                      <button
                        className="btn btn-sm"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            const released = await incubation.snapshot(pid, key);
                            setSnapshot(true);
                            setHandoff(
                              JSON.stringify(
                                {
                                  提交时: released,
                                  当前: {
                                    package: current,
                                    requirements: board.items.filter(
                                      (r) => current.requirements.includes(r.id) || current.joint.includes(r.id),
                                    ),
                                    sources: board.sources.filter((s) =>
                                      s.refs.some(
                                        (k) =>
                                          k === key ||
                                          current.requirements.includes(k) ||
                                          current.joint.includes(k),
                                      ),
                                    ),
                                  },
                                },
                                null,
                                2,
                              ),
                            );
                          })
                        }
                      >
                        查看提交快照
                      </button>
                      <button
                        className="btn btn-sm"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            setMessage(await incubation.resume(pid, key));
                            await refresh();
                          })
                        }
                      >
                        对账与恢复
                      </button>
                    </div>
                  </>
                )}
                {verdict.reasons.map((s, i) => (
                  <span className="inc-warn" key={i}>
                    {s}
                  </span>
                ))}
                {verdict.completion.map((s, i) => (
                  <span key={i}>完成条件 · {s}</span>
                ))}
                <div className="inc-bar">负责 {current.requirements.map(jump)}</div>
                {!!current.joint.length && <div className="inc-bar">联验 {current.joint.map(jump)}</div>}
                {(
                  [
                    ['开工等合并', current.depends],
                    ['开工等验收', current.verified],
                    ['完成等验收', current.completion_depends],
                    ['影响下游', downstream(board.packages, key).map((p) => p.id)],
                  ] as const
                ).map(
                  ([title, list]) =>
                    !!list.length && (
                      <div key={title} className="inc-bar">
                        {title}
                        {list.map(jump)}
                      </div>
                    ),
                )}
                {!!current.points.length && <div>负责验收点 · {current.points.join('、')}</div>}
                {current.parent && (
                  <div>
                    {current.replaces ? '替代' : '补充'}原包 {jump(current.parent)}
                  </div>
                )}
                {current.blocker && <span>风险 · {current.blocker}</span>}
                {current.site && <span>现场 · {current.site}</span>}
                {current.boundary && <span>责任 · {current.boundary}</span>}
                <div className="inc-text">{current.detail}</div>
                {(current.status || verdict.link) && (
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      create({
                        ...pack,
                        id: uid('P'),
                        parent: key,
                        title: current.title + ' · 增量',
                        requirements: current.requirements,
                        points: current.points,
                        depends: current.depends,
                        verified: current.verified,
                        completion_depends: current.completion_depends,
                        site: current.site,
                        hold: current.blocker,
                      })
                    }
                  >
                    另建增量
                  </button>
                )}
              </>
            )}
            {'ac' in current && (
              <>
                <span>来源 · {current.source || '待补'}</span>
                <span>
                  岗位 / 入口 · {current.role} {current.entry}
                </span>
                <span>验收 · {current.ac || '待补'}</span>
                {!!current.points.length && <span>验收点 · {current.points.join('、')}</span>}
                {current.negative && <span>反例 · {current.negative}</span>}
                {current.note && <span>决定 · {current.note}</span>}
                {current.question && <span className="inc-warn">待答复 · {current.question}</span>}
                {!!current.status && <span>清单状态 · {current.status}</span>}
                {current.excluded && <span>排除 · {current.excluded}</span>}
                <div className="inc-bar">
                  责任 {related.filter((p) => p.requirements.includes(key)).map((p) => jump(p.id))}
                </div>
                <div className="inc-bar">
                  联验 {related.filter((p) => p.joint.includes(key)).map((p) => jump(p.id))}
                </div>
                {current.declared.some((id) => !related.some((p) => p.id === id)) && (
                  <span className="inc-warn">
                    原清单声明 {current.declared.join('、')}，与包索引不一致，请核对。
                  </span>
                )}
                <div className="inc-bar">
                  软件 · {outcomes[checks[key]]} · 现场 {outcomes[view.site_checks[key]]}
                  <button className="btn btn-sm" onClick={() => review()}>
                    记录验收
                  </button>
                  <button className="btn btn-sm" onClick={() => review(key, 'site')}>
                    现场核对
                  </button>
                </div>
                {evidenceFor
                  .slice()
                  .reverse()
                  .map((e, i) => (
                    <div className="inc-record" key={i}>
                      {kinds[e.kind]} {e.point} · {outcomes[e.result]}{' '}
                      {view.stamps[key] !== e.stamp ? ' · 范围已变' : ''}
                      <br />
                      {e.environment} / {e.version} / {e.role} · {e.at}
                      <br />
                      {e.actual}
                    </div>
                  ))}
              </>
            )}
            {'refs' in current && (
              <>
                <div className="inc-bar">影响 {current.refs.map(jump)}</div>
                {current.supersedes && (
                  <span>
                    局部替代 · {current.supersedes}{' '}
                    {board.sources.some((s) => s.id === current.supersedes) && jump(current.supersedes)}
                  </span>
                )}
                {board.sources
                  .filter((s) => s.supersedes === key || s.supersedes.startsWith(key + ' '))
                  .map((s) => (
                    <span key={s.id}>
                      相关修订 {jump(s.id)} {s.resolution || s.text}
                    </span>
                  ))}
                {['已发接口', '用户决定'].includes(current.kind) && (
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      setEdit({
                        group: 'sources',
                        create: true,
                        row: {
                          ...source,
                          id: uid('S'),
                          kind: current.kind === '已发接口' ? '冲突' : '用户决定',
                          supersedes: key,
                          refs: current.refs,
                        },
                      })
                    }
                  >
                    新增修订，保留原文
                  </button>
                )}
                {current.resolution && <span>核对结论 · {current.resolution}</span>}
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    setEdit({
                      group: 'items',
                      create: true,
                      row: { ...requirement, id: uid('R'), source: key, text: current.text },
                    })
                  }
                >
                  从原文提取需求
                </button>
              </>
            )}
            {refs.map((s) => (
              <details key={s.id}>
                <summary>
                  {s.kind} · {s.position}
                </summary>
                <div className="inc-text">{s.text}</div>
                {s.resolution}
                {jump(s.id)}
              </details>
            ))}
          </aside>
        </div>
      )}
      {board.evidence.some((e) => e.kind === 'external') && (
        <details>
          <summary>外部前置核对记录</summary>
          {board.evidence
            .filter((e) => e.kind === 'external')
            .slice()
            .reverse()
            .map((e, i) => (
              <div key={i}>
                {e.target} · {outcomes[e.result]} · {e.role} / {e.version} / {e.environment} · {e.actual} · {e.at}
              </div>
            ))}
        </details>
      )}
      {diff && (
        <ComparePanel key={revision} {...diff} view={view} busy={busy} save={save} close={close} error={error} />
      )}
      {edit && <Editor edit={edit} view={view} busy={busy} save={save} close={close} error={error} />}
      {confirm && (
        <Modal
          title={project.name + ' · 确认提交 ' + valid.length + ' 包'}
          onClose={close}
          busy={busy}
          footer={
            <>
              <button className="btn" disabled={busy} onClick={close}>
                取消
              </button>
              <button className="btn btn-primary" disabled={!valid.length || busy} onClick={publish}>
                确认建单并分析
              </button>
            </>
          }
        >
          <div className="inc-stack">
            <span>版本 {revision} · 只提交下列范围，后续仍须需求审核和代码审核。</span>
            {valid.map((s) => {
              const p = board.packages.find((p) => p.id === s.id)!;
              return (
                <div className="inc-record" key={s.id}>
                  <strong>
                    {s.id} · {p.title}
                  </strong>{' '}
                  {hidden.includes(s.id) && '筛选外'}
                  <div>
                    负责 {p.requirements.join('、')} · {p.boundary}
                  </div>
                  {board.packages.some((q) => q.id !== p.id && q.title === p.title) && (
                    <span className="inc-warn">存在同名包，请核对范围。</span>
                  )}
                  <button className="btn btn-sm" disabled={busy} onClick={() => select([s.id], false)}>
                    移除
                  </button>
                </div>
              );
            })}
            {error && <div className="inc-warn">{error}</div>}
          </div>
        </Modal>
      )}
      {handoff && (
        <Modal
          title={snapshot ? '原始快照与当前草稿' : '交接记录 · 不含执行授权'}
          width="var(--measure)"
          onClose={close}
        >
          <div className="field">
            <textarea readOnly rows={18} value={handoff} onFocus={(e) => e.target.select()} />
            <span>
              {snapshot
                ? '只读对照，原单内容不会随草稿变化。'
                : '选中并复制，包含本项目已确认的资料、证据与原单号。'}
            </span>
          </div>
        </Modal>
      )}
    </div>
  );
}
