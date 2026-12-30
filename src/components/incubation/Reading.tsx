import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getBlueprintDraft,
  type BlueprintDraft,
  type BlueprintDraftSummary,
  type Project,
} from '../../services';
import Markdown from '../Markdown';
import type { View, Group } from '../../services/incubation';
import { outcomes } from './board';
import {
  catalog,
  delivery,
  lessons,
  studyRoute,
  readState,
  title,
  type Feature,
  type Progress,
  type ReadingMode,
} from './guide';
import Select from '../Select';
import Callout from '../Callout';

type Props = {
  project: Project;
  view: View;
  mode: ReadingMode;
  drafts: BlueprintDraftSummary[];
  onDraft: (id: string) => void;
  switchMode: (mode: ReadingMode) => void;
  inspect: (group: Group, id: string) => void;
  refresh: () => void;
  busy: boolean;
  error: string;
};
const distinct = (values: string[]) => [...new Set(values.filter(Boolean))];
const options = (all: string, values: string[]) => [
  { value: '', label: all },
  ...distinct(values).map((value) => ({ value, label: value })),
];
const brief = (list: string[], n = 4) =>
  list.slice(0, n).join('、') + (list.length > n ? ' 等 ' + list.length + ' 项' : '');
function load(key: string): Progress {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '{}');
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

function DraftReading({
  drafts,
  onDraft,
  project,
  mode,
}: Pick<Props, 'drafts' | 'onDraft' | 'project' | 'mode'>) {
  const [id, setId] = useState('');
  const [data, setData] = useState<BlueprintDraft>();
  const [error, setError] = useState('');
  const selected = drafts.find((d) => d.id === id) || drafts[0];
  useEffect(() => {
    let active = true;
    setData(undefined);
    setError('');
    if (selected)
      getBlueprintDraft(selected.id)
        .then((v) => {
          if (!active) return;
          if (v?.draft.project_id === project.id) setData(v.draft);
          else setError('草稿不可用');
        })
        .catch((e) => {
          if (active) setError(String(e));
        });
    return () => {
      active = false;
    };
  }, [selected?.id, selected?.updated_at, project.id]);
  return (
    <div className="inc-split reading-split">
      <div className="panel inc-list">
        {drafts.map((d) => (
          <button
            key={d.id}
            className={'reading-row' + (selected === d ? ' on' : '')}
            onClick={() => setId(d.id)}
          >
            <strong>{d.title}</strong>
            <span>
              {d.task_count} 项任务 · {d.spec_count} 份规格
            </span>
          </button>
        ))}
      </div>
      <div className="inc-detail inc-pad inc-stack panel" key={selected?.id}>
        {error ||
          (!data ? (
            '读取草稿…'
          ) : (
            <>
              <div className="inc-bar">
                <strong>{data.title}</strong>
                <button className="btn btn-sm inc-end" onClick={() => onDraft(data.id)}>
                  查看原草稿
                </button>
              </div>
              <span>快速孵化草稿 · 以下为计划内容，实施与验收情况请核对原单。</span>
              <div className="inc-text">{data.brief}</div>
              {mode === 'learn' && data.prd_markdown && <Markdown md={data.prd_markdown} />}
              {data.tasklist.map((t, i) => (
                <div key={i} className="inc-record inc-stack">
                  <strong>
                    {t.id} · {t.title}
                  </strong>
                  <span>{t.description}</span>
                </div>
              ))}
              {!data.tasklist.length && <span>尚未拆解任务</span>}
              {data.specs.map((s, i) => (
                <details key={i}>
                  <summary>{s.title}</summary>
                  <Markdown md={s.content_markdown} />
                </details>
              ))}
            </>
          ))}
      </div>
    </div>
  );
}

export default function Reading({
  project,
  view,
  mode,
  switchMode,
  inspect,
  refresh,
  busy,
  error,
  drafts,
  onDraft,
}: Props) {
  const [quick, setQuick] = useState(false);
  const storage = 'AutoForge:reading:' + project.id;
  const [progress, setProgress] = useState<Progress>(() => load(storage));
  const [warning, setWarning] = useState(false);
  const [selected, setSelected] = useState('');
  const [query, setQuery] = useState('');
  const [domain, setDomain] = useState('');
  const [role, setRole] = useState('');
  const [folder, setFolder] = useState('');
  const [filter, setFilter] = useState('');
  const currentRef = useRef<HTMLButtonElement>(null);
  const features = useMemo(() => catalog(view), [view]);
  const chapters = useMemo(() => lessons(features, view.board.packages), [features, view]);
  const live = features.filter((f) => !f.item.excluded);
  const learning = mode === 'learn';
  const reviewed = (f: Feature) => readState(f, progress) === '已读';
  const needs = (f: Feature) => f.issues.length > 0 || progress[f.id]?.flag;
  const count = live.filter(reviewed).length;
  const changed = live.filter((f) => readState(f, progress) === '有更新').length;
  const flagged = live.filter(needs).length;
  const excluded = features.length - live.length;
  const selectedList = filter === '排除' ? features.filter((f) => f.item.excluded) : live;
  const folders = distinct(features.map((f) => f.folder));
  const scoped = features.filter((f) => !folder || f.folder === folder);
  const domains = distinct(scoped.map((f) => f.domain));
  const roles = distinct(scoped.flatMap((f) => f.roles));
  const matches = (f: Feature) =>
    (!folder || folder === f.folder) &&
    (!domain || domain === f.domain) &&
    (!role || f.roles.includes(role)) &&
    (!query.trim() || f.search.includes(query.trim().toLowerCase()));
  const visible = selectedList.filter(
    (f) =>
      matches(f) &&
      (filter === '待核对'
        ? needs(f)
        : filter === '我标记的'
          ? progress[f.id]?.flag
          : filter === '待阅读'
            ? !reviewed(f)
            : filter === '有更新'
              ? readState(f, progress) === '有更新'
              : true),
  );
  const choices = chapters.filter((c) => c.items.some(matches));
  const chapter = choices.find((c) => c.items.some((f) => f.id === selected)) || choices[0];
  const route = learning ? studyRoute(choices, chapter) : [];
  const following = route.length ? route[route.indexOf(chapter) + 1] : undefined;
  const active = learning
    ? chapter?.items.find((f) => f.id === selected) || chapter?.items[0]
    : visible.find((f) => f.id === selected) || visible[0];
  const index = learning ? choices.indexOf(chapter) : visible.indexOf(active);
  const length = learning ? choices.length : visible.length;
  const rows = new Map(view.rows.map((r) => [r.id, r]));
  const packages = new Map(view.board.packages.map((p) => [p.id, p]));
  const stamps = active && readState(active, progress);
  const hasBoard = learning ? live.length > 0 : features.length > 0;
  const usingDrafts = drafts.length > 0 && (quick || !hasBoard);
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: 'nearest' });
  }, [mode, active?.id]);
  function focus(id: string, to: ReadingMode = mode) {
    setSelected(id);
    if (!id || !scoped.some((f) => f.id === id)) setFolder('');
    setQuery('');
    setRole('');
    setDomain('');
    setFilter('');
    if (to !== mode) switchMode(to);
  }
  function move(i: number) {
    const f = learning ? choices[i]?.items[0] : visible[i];
    if (f) setSelected(f.id);
  }
  function mark(list: Feature[], action: 'read' | 'unread' | 'flag') {
    const next = { ...progress };
    for (const f of list) {
      const prev = next[f.id];
      next[f.id] = {
        stamp: action === 'flag' ? prev?.stamp || '' : action === 'read' ? f.stamp : '',
        flag: action === 'flag' ? !prev?.flag : !!prev?.flag,
      };
    }
    setProgress(next);
    try {
      localStorage.setItem(storage, JSON.stringify(next));
      setWarning(false);
    } catch {
      setWarning(true);
    }
  }
  const refs = (ids: string[]) =>
    ids.map((id) => {
      const p = packages.get(id);
      const target = chapters.find((c) => c.owners.some((o) => o.id === id));
      return target ? (
        <button key={id} className="btn btn-sm" onClick={() => focus(target.items[0].id)}>
          {p?.title || id}
        </button>
      ) : p ? (
        <button key={id} className="btn btn-sm" onClick={() => inspect('packages', id)}>
          {p.title || id} · 查看包
        </button>
      ) : (
        <span className="chip amber" key={id}>
          {id} 未关联
        </span>
      );
    });
  const status = (f: Feature) => (
    <span className={'chip ' + (readState(f, progress) === '有更新' ? 'amber' : reviewed(f) ? 'green' : '')}>
      {readState(f, progress)}
    </span>
  );
  const inOrder = choices.flatMap((c) => c.items);
  const nextUnread =
    inOrder.find((f) => readState(f, progress) === '有更新') || inOrder.find((f) => !reviewed(f));
  return (
    <div className="inc-stack inc-board">
      <div className="inc-bar">
        <strong>{learning ? '项目学习' : '功能清单'}</strong>
        <span>版本 {view.revision}</span>
        {drafts.length > 0 && hasBoard && (
          <div className="seg">
            <button className={quick ? '' : 'on'} onClick={() => setQuick(false)}>
              项目拆解
            </button>
            <button className={quick ? 'on' : ''} onClick={() => setQuick(true)}>
              快速草稿
            </button>
          </div>
        )}
        <span className="inc-end">
          {usingDrafts ? '快速草稿 ' + drafts.length : '本机已读 ' + count + ' / ' + live.length}
        </span>
        <button className="btn btn-sm" disabled={busy} onClick={refresh}>
          刷新
        </button>
      </div>
      {error && <Callout tone="error">{error}</Callout>}
      {warning && <Callout tone="warn">本机存储不可用，本次阅读记录仅在当前页面保留。</Callout>}
      {usingDrafts ? (
        <DraftReading {...{ drafts, onDraft, project, mode }} />
      ) : !hasBoard ? (
        <div className="panel inc-stack inc-pad">
          <strong>{project.name}</strong>
          {project.description}
          <div>
            {features.length
              ? '所有功能均已排除'
              : '尚无拆解后的功能。先导入需求、页面清单或开发包，再查看业务流程。'}
          </div>
          <button className="btn" onClick={() => inspect('items', '')}>
            进入项目孵化
          </button>
        </div>
      ) : (
        <>
          {learning ? (
            <div className="panel inc-stack inc-pad">
              <strong>
                {project.name} · {choices.length} 节
              </strong>
              {project.description && <div>{project.description}</div>}
              <div>业务范围 · {brief(distinct(inOrder.map((f) => f.domain)), 6) || '待补充'}</div>
              <div>参与岗位 · {brief(distinct(inOrder.flatMap((f) => f.roles)), 6) || '资料未注明'}</div>
              {route.length > 0 && (
                <div className="inc-bar">
                  <strong>导读路线</strong>
                  {route.map((c, i) => (
                    <span key={c.key}>
                      {i > 0 ? ' → ' : ''}
                      <button
                        className={'btn btn-sm ' + (c === chapter ? 'btn-accent' : '')}
                        onClick={() => setSelected(c.items[0].id)}
                      >
                        {c.name}
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div>
                {route.length
                  ? '导读路线根据本节的开发依赖推导，实际操作顺序以业务流程为准。'
                  : '当前范围没有可串联的开发依赖。可按场景、责任包或业务域逐节学习。'}
              </div>
              <div className="inc-bar">
                <button
                  className="btn btn-sm"
                  disabled={!nextUnread}
                  onClick={() => nextUnread && focus(nextUnread.id)}
                >
                  {nextUnread && readState(nextUnread, progress) === '有更新'
                    ? '先看更新'
                    : nextUnread
                      ? '继续未读'
                      : '当前无未读'}
                </button>
                <span>
                  待核对 {flagged} · 已排除 {excluded}
                </span>
              </div>
            </div>
          ) : (
            <div className="inc-bar">
              <div className="seg inc-wrap">
                {[
                  ['', '全部 ' + live.length],
                  ['待阅读', '待阅读 ' + (live.length - count)],
                  ['有更新', '有更新 ' + changed],
                  ['待核对', '待核对 ' + flagged],
                  ['我标记的', '我标记的'],
                  ['排除', '排除 ' + excluded],
                ].map(([k, v]) => (
                  <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>
                    {v}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="inc-grid">
            <div className="field">
              <input
                aria-label="搜索功能"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索功能、入口、需求编号或开发包"
              />
            </div>
            {folders.length > 0 && (
              <Select
                value={folder}
                onChange={(v) => {
                  setFolder(v);
                  setRole('');
                  setDomain('');
                  setSelected('');
                }}
                options={options('全部资料目录', folders)}
              />
            )}
            <Select value={domain} onChange={setDomain} options={options('全部业务域', domains)} />
            <Select value={role} onChange={setRole} options={options('全部岗位', roles)} />
          </div>
          <div className="inc-bar">
            <span>
              {length} {learning ? '节 · 命中后展示整节上下文' : '项'}
            </span>
            <span className="inc-end">阅读标记仅保存在本机，不改变审批和验收结果。</span>
          </div>
          {!active ? (
            <div className="panel inc-pad inc-bar">
              没有符合条件的内容
              <button className="btn btn-sm" onClick={() => focus('')}>
                清空筛选
              </button>
            </div>
          ) : (
            <div className="inc-split reading-split">
              <div className="panel inc-list">
                {learning
                  ? choices.map((c, i) => (
                      <button
                        key={c.key}
                        ref={chapter === c ? currentRef : null}
                        className={'reading-row' + (chapter === c ? ' on' : '')}
                        onClick={() => move(i)}
                      >
                        <span className="inc-bar">
                          <span>
                            {i + 1} · {c.kind}
                          </span>
                          <span className="inc-end">
                            {c.items.filter(reviewed).length}/{c.items.length} 已读
                          </span>
                        </span>
                        <strong>{c.name}</strong>
                        <span className="inc-clip">
                          {c.items[0].folder && c.items[0].folder + ' · '}
                          {brief(distinct(c.items.map((f) => f.domain)))}
                        </span>
                      </button>
                    ))
                  : visible.map((f) => (
                      <button
                        key={f.id}
                        ref={active === f ? currentRef : null}
                        className={'reading-row' + (active === f ? ' on' : '')}
                        onClick={() => setSelected(f.id)}
                      >
                        <span className="inc-bar">
                          {f.domain} · {f.id}
                          <span className="inc-end">{status(f)}</span>
                        </span>
                        <strong>{title(f.item)}</strong>
                        <span className="inc-clip">
                          {progress[f.id]?.flag ? '已标记 · ' : ''}
                          {f.issues.length && !f.item.excluded ? '待核对 · ' : ''}
                          {f.item.scene || f.entry || f.owners.map((p) => p.title).join('、') || '缺入口'} ·
                          软件{outcomes[view.checks[f.id]] || '待核'}
                        </span>
                      </button>
                    ))}
              </div>
              <div className="panel inc-pad inc-stack inc-detail" key={learning ? chapter.key : active.id}>
                <div className="inc-bar">
                  <button className="btn btn-sm" disabled={index <= 0} onClick={() => move(index - 1)}>
                    上一{learning ? '节' : '项'}
                  </button>
                  {index + 1} / {length}
                  <button
                    className="btn btn-sm"
                    disabled={index + 1 >= length}
                    onClick={() => move(index + 1)}
                  >
                    下一{learning ? '节' : '项'}
                  </button>
                  {following && (
                    <button
                      className="btn btn-sm btn-accent"
                      onClick={() => setSelected(following.items[0].id)}
                    >
                      沿路线继续
                    </button>
                  )}
                  <button
                    className="btn btn-sm inc-end"
                    disabled={!!active.item.excluded}
                    onClick={() => focus(active.id, learning ? 'features' : 'learn')}
                  >
                    {learning ? '查看功能' : '进入对应章节'}
                  </button>
                </div>
                {learning ? (
                  <section className="inc-stack">
                    <strong>{chapter.name}</strong>
                    <details className="inc-record">
                      <summary>讲解提纲 · 如何向别人介绍这一节</summary>
                      <p>
                        这部分覆盖{brief(distinct(chapter.items.map((f) => f.domain)))}，主要功能包括
                        {brief(chapter.items.map((f) => title(f.item)))}。
                      </p>
                      {chapter.items.map((f) => (
                        <p key={f.id}>
                          {f.roles.join('、') || '岗位待补'} · {f.entry || '入口待补'} → {title(f.item)} →{' '}
                          {f.item.ac || '验收待补'}
                        </p>
                      ))}
                      {chapter.owners.map((p) => (
                        <div key={p.id}>
                          {p.title || p.id} · {delivery(p, rows.get(p.id))}
                        </div>
                      ))}
                      <p>
                        软件验收通过 {chapter.items.filter((f) => view.checks[f.id] === 'pass').length} /{' '}
                        {chapter.items.length} 项，现场通过{' '}
                        {chapter.items.filter((f) => view.site_checks[f.id] === 'pass').length} 项。
                      </p>
                    </details>
                    {chapter.uncertain && <Callout tone="warn">依赖缺失或无法排序，请先核对关联包。</Callout>}
                    <div className="inc-bar">
                      前置功能 {chapter.before.length ? refs(chapter.before) : '暂无已登记前置'}
                    </div>
                    <div>
                      谁来使用 · {distinct(chapter.items.flatMap((f) => f.roles)).join('、') || '待补充'}
                    </div>
                    <div>
                      从哪里进入 ·{' '}
                      {distinct(chapter.items.map((f) => f.entry))
                        .filter(Boolean)
                        .join('、') || '待补充'}
                    </div>
                    {distinct(chapter.items.flatMap((f) => f.pages.map((p) => p.scope))).map((scope) => (
                      <div key={scope}>页面范围 · {scope}</div>
                    ))}
                    {chapter.items.map((f) => (
                      <div key={f.id} className="inc-record inc-stack">
                        <div className="inc-bar">
                          <button className="inc-id" onClick={() => focus(f.id, 'features')}>
                            {f.id} · {f.domain}
                          </button>
                          {status(f)}
                        </div>
                        <strong>{f.item.text}</strong>
                        <div>预期结果 · {f.item.ac || '验收条件待补充'}</div>
                        {f.item.negative && <div>例外 · {f.item.negative}</div>}
                        {f.issues.length > 0 && (
                          <span className="inc-warn">待核对 · {f.issues.join('、')}</span>
                        )}
                        <div>
                          软件验收 · {outcomes[view.checks[f.id]] || '待核'}　现场 ·{' '}
                          {outcomes[view.site_checks[f.id]] || '待核'}
                        </div>
                      </div>
                    ))}
                    {!!chapter.completion.length && (
                      <div className="inc-bar">完成前还需验收 {refs(chapter.completion)}</div>
                    )}
                    <div className="inc-bar">
                      下游功能 {chapter.after.length ? refs(chapter.after) : '暂无已登记下游'}
                    </div>
                    <details className="inc-record">
                      <summary>试着复述 · 谁从哪里进入，做成什么，如何确认结果？</summary>
                      <p>从上一个环节得到什么？哪些条件会阻止继续操作？接下来谁会使用结果？</p>
                      <p>本节的例外和待核对项有哪些？哪些已有证据，哪些仍需确认？</p>
                    </details>
                    <div className="inc-bar">
                      <button
                        className="btn btn-primary"
                        onClick={() => {
                          mark(chapter.items, 'read');
                          move(index + 1);
                        }}
                      >
                        {index + 1 < length ? '本节已读，下一节' : '标记本节已读'}
                      </button>
                      <button className="btn btn-sm" onClick={() => mark(chapter.items, 'unread')}>
                        重读本节
                      </button>
                    </div>
                  </section>
                ) : (
                  <section className="inc-stack">
                    <div className="inc-bar">
                      <strong>
                        {active.id} · {active.domain}
                      </strong>
                      {status(active)}
                    </div>
                    <strong className="inc-text">{active.item.text}</strong>
                    {active.item.excluded ? (
                      <Callout tone="warn">已排除 · {active.item.excluded}</Callout>
                    ) : (
                      active.issues.length > 0 && <Callout tone="warn">{active.issues.join(' · ')}</Callout>
                    )}
                    <div>场景 · {active.item.scene || '未注明'}</div>
                    <div>岗位 · {active.roles.join('、') || '未注明'}</div>
                    <div>入口 · {active.entry || '未注明'}</div>
                    <div className="inc-text">验收条件 · {active.item.ac || '待补充'}</div>
                    {!!active.item.points.length && <div>验收点 · {active.item.points.join('、')}</div>}
                    {active.item.negative && <div>反例 · {active.item.negative}</div>}
                    {active.item.note && <div>决定 / 问题编号 · {active.item.note}</div>}
                    <div>
                      软件验收 · {outcomes[view.checks[active.id]] || '待核'}　现场 ·{' '}
                      {outcomes[view.site_checks[active.id]] || '待核'}
                    </div>
                    <div className="inc-bar">
                      <button
                        className="btn btn-primary"
                        onClick={() => mark([active], reviewed(active) ? 'unread' : 'read')}
                      >
                        {reviewed(active) ? '标为未读' : stamps === '有更新' ? '已读更新' : '标为已读'}
                      </button>
                      <button className="btn" onClick={() => mark([active], 'flag')}>
                        {progress[active.id]?.flag ? '取消标记' : '标记待复核'}
                      </button>
                      <button className="btn" onClick={() => inspect('items', active.id)}>
                        去核对与验收
                      </button>
                    </div>
                    <div className="inc-record inc-stack">
                      <strong>开发与交付</strong>
                      {active.related.map((p) => (
                        <div className="inc-bar" key={p.id}>
                          <button className="inc-id" onClick={() => inspect('packages', p.id)}>
                            {active.owners.includes(p) ? '责任' : '联验'} · {p.title || p.id}
                          </button>
                          <span>{delivery(p, rows.get(p.id))}</span>
                        </div>
                      ))}
                      {!active.related.length && <span>未关联开发包</span>}
                      <span>资料来源 · {active.item.source || '未注明'}</span>
                      {active.sources.map((s) => (
                        <button className="inc-id" key={s.id} onClick={() => inspect('sources', s.id)}>
                          {s.kind} · {s.position || s.id}
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
