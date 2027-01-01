import { useEffect, useState } from 'react';
import Icon from '../components/Icon';
import Select from '../components/Select';
import {
  listProjects,
  listIssuesPage,
  listWorkItems,
  type IssuePage,
  type Project,
  type WorkItem,
} from '../services';
import Dashboard, { SubmitIssueModal } from './Dashboard';
import { LEDGER_STATUS_LABEL, LEDGER_STATUS_CHIP } from './Audit';
import Trace from './Trace';

const work = { home: '待处理', running: '运行中', overview: '工厂概览', trace: '运行诊断' };
const requirements = { issues: '全部需求', triage: '待整理', blueprint: '需求孵化' };
export type WorkspaceView = keyof typeof work | keyof typeof requirements;
export type IssueLink = { projectId: string; issueId: string; crId?: string };
const groups = [
  ['需求审核', ['pending_issue_review']],
  ['代码审核', ['pending_code_review']],
  ['异常处理', ['analysis_failed', 'execution_failed', 'merge_failed', 'merge_conflict']],
] as const;
const pending = new Set<string>(groups.flatMap((g) => [...g[1]]));
const pageSize = 50;
export function Workspace({
  active,
  view,
  scope,
  select,
  navigate,
  open,
  stage,
  directory,
  chat,
  children,
}: {
  active: boolean;
  view: WorkspaceView;
  scope: string;
  select: (id: string) => void;
  navigate: (view: WorkspaceView) => void;
  open: (target: IssueLink) => void;
  stage: (id: string, status: string) => void;
  directory: (architecture: boolean) => void;
  chat: () => void;
  children?: React.ReactNode;
}) {
  const req = view in requirements;
  const [projects, setProjects] = useState<Project[]>([]);
  const [items, setItems] = useState<WorkItem[]>([]);
  const [submit, setSubmit] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(true);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [offset, setOffset] = useState(0);
  const [issues, setIssues] = useState<IssuePage>({ items: [], total: 0 });
  const status = view === 'triage' ? 'triage' : filter;
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const activeProjects = projects.filter((p) => p.status === 'active');
  const activeScope = projectById.get(scope)?.status === 'active' ? scope : '';
  useEffect(() => {
    let alive = true;
    listProjects()
      .then((ps) => {
        if (alive) setProjects(ps);
      })
      .catch((e) => {
        if (alive) setError(String(e));
      });
    return () => {
      alive = false;
    };
  }, [refresh, view]);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    setBusy(true);
    setError('');
    const load = async () => {
      try {
        if (view === 'issues' || view === 'triage') {
          const data = await listIssuesPage(activeScope, status, query, pageSize, offset, false, false);
          if (alive) setIssues(data);
        } else if (view === 'home' || view === 'running') {
          const data = await listWorkItems();
          if (alive) {
            setItems(data);
            setError('');
          }
        }
      } catch (e) {
        if (alive) setError(String(e));
      } finally {
        if (alive) setBusy(false);
      }
    };
    const timer = setTimeout(load, query && req ? 200 : 0);
    const poll = view === 'home' || view === 'running' ? setInterval(load, 15000) : undefined;
    return () => {
      alive = false;
      clearTimeout(timer);
      clearInterval(poll);
    };
  }, [active, view, refresh, activeScope, status, query, offset]);
  const scoped = items.filter((i) => !activeScope || i.project_id === activeScope);
  const running = scoped.filter((i) => !pending.has(i.status));
  const rows = (list: WorkItem[]) =>
    list.map((i) => (
      <button
        className="lc-row"
        key={i.cr_id || i.issue_id}
        disabled={projectById.get(i.project_id)?.status !== 'active'}
        onClick={() => open({ projectId: i.project_id, issueId: i.issue_id, crId: i.cr_id ?? undefined })}
      >
        <Icon name={i.cr_id ? 'code' : 'file'} size={17} />
        <span>
          <strong>{i.title}</strong>
          <small>
            {projectById.get(i.project_id)?.name || '已归档项目'}
            {projectById.get(i.project_id)?.status === 'inactive' ? '（已停用）' : ''} ·{' '}
            {i.cr_id ? 'CR' : '需求'} {(i.cr_id || i.issue_id).slice(0, 8)} · {i.updated_at}
          </small>
        </span>
        <span className={'chip ' + (LEDGER_STATUS_CHIP[i.status] || '')}>
          {LEDGER_STATUS_LABEL[i.status] || i.status}
        </span>
        <Icon name="chevRight" size={15} />
      </button>
    ));
  const list = (title: string, entries: WorkItem[]) => (
    <section key={title} className="panel">
      <div className="panel-head">
        <strong>{title}</strong>
        <span className="chip">{entries.length}</span>
      </div>
      {rows(entries)}
    </section>
  );
  const simple = view === 'home' || view === 'running' || view === 'issues' || view === 'triage';
  return (
    <div className="content">
      <div className="audit-top lc-header">
        <strong>{req ? '需求' : '工作台'}</strong>
        <div className="seg">
          {Object.entries(req ? requirements : work).map(([id, label]) => (
            <button
              key={id}
              className={id === view ? 'on' : ''}
              onClick={() => {
                setOffset(0);
                navigate(id as WorkspaceView);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {simple && (
          <>
            <div className="lc-pick">
              <Select
                value={activeScope}
                onChange={(id) => {
                  setOffset(0);
                  select(id);
                }}
                options={[
                  { value: '', label: '全部项目' },
                  ...activeProjects.map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            </div>
            <button className="icon-btn" title="刷新" onClick={() => setRefresh((r) => r + 1)}>
              <Icon name="refresh" />
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => setSubmit(true)}>
              <Icon name="plus" size={14} />
              新建需求
            </button>
          </>
        )}
      </div>
      {view === 'overview' ? (
        <Dashboard onOpenInAudit={open} onOpenStage={stage} />
      ) : view === 'trace' ? (
        <Trace />
      ) : view === 'blueprint' ? (
        children
      ) : (
        <div className="scroll lc-scroll">
          <div className="lc-stack lc-page">
            {req && (
              <div className="lc-line">
                <label className="field lc-grow">
                  <input
                    placeholder="搜索需求标题或编号"
                    value={query}
                    onChange={(e) => {
                      setOffset(0);
                      setQuery(e.target.value);
                    }}
                  />
                </label>
                {view === 'issues' && (
                  <Select
                    value={filter}
                    options={[
                      { value: 'all', label: '全部状态' },
                      ...Object.entries(LEDGER_STATUS_LABEL).map(([value, label]) => ({ value, label })),
                    ]}
                    onChange={(v) => {
                      setOffset(0);
                      setFilter(v);
                    }}
                  />
                )}
                {activeScope ? (
                  <button className="btn btn-sm" onClick={() => stage(activeScope, status)}>
                    批量整理与导出
                  </button>
                ) : (
                  <small>选择项目后可批量整理与导出</small>
                )}
              </div>
            )}
            {error ? (
              <div role="alert">{error}</div>
            ) : busy ? (
              <div className="empty-compact">正在读取…</div>
            ) : req ? (
              <>
                <section className="panel">
                  <div className="panel-head">
                    <strong>
                      {view === 'triage' ? '待整理的念头' : '需求总账'} · {issues.total}
                    </strong>
                  </div>
                  {rows(issues.items.map((i) => ({ ...i, issue_id: i.id, cr_id: null })))}
                  {!issues.items.length && <div className="lc-pad">没有匹配的需求</div>}
                </section>
                {issues.total > pageSize && (
                  <div className="lc-line">
                    <button
                      className="btn btn-sm"
                      disabled={!offset}
                      onClick={() => setOffset(offset - pageSize)}
                    >
                      上一页
                    </button>
                    {offset / pageSize + 1} / {Math.ceil(issues.total / pageSize)}
                    <button
                      className="btn btn-sm"
                      disabled={offset + pageSize >= issues.total}
                      onClick={() => setOffset(offset + pageSize)}
                    >
                      下一页
                    </button>
                  </div>
                )}
              </>
            ) : view === 'running' ? (
              running.length ? (
                list('在途任务', running)
              ) : (
                <div className="empty-compact">暂无运行中的任务</div>
              )
            ) : (
              <div className="lc-split">
                <div className="lc-stack">
                  <div className="lc-line">
                    <strong>待处理 · {scoped.length - running.length}</strong>
                    <small>同一变更只计一次</small>
                  </div>
                  {groups.map(([title, states]) => {
                    const part = scoped.filter((i) => (states as readonly string[]).includes(i.status));
                    return part.length ? list(title, part) : null;
                  })}
                  {scoped.length === running.length && (
                    <div className="panel lc-pad">
                      {projects.length ? '当前没有待处理事项' : '请先在项目目录创建项目'}
                    </div>
                  )}
                </div>
                <div className="lc-stack">
                  <section className="panel">
                    <div className="panel-head">
                      <strong>项目与协作</strong>
                    </div>
                    <button className="lc-row" onClick={() => directory(true)}>
                      <Icon name="layers" />
                      <span>
                        查看架构地图<small>模块、文件与项目依据</small>
                      </span>
                    </button>
                    <button className="lc-row" onClick={chat}>
                      <Icon name="chat" />
                      <span>
                        与 AI 讨论<small>核对结论并生成项目产物</small>
                      </span>
                    </button>
                    <button className="lc-row" onClick={() => directory(false)}>
                      <Icon name="cloudUpload" />
                      <span>
                        交付与服务器<small>版本、环境与维护团队</small>
                      </span>
                    </button>
                  </section>
                  <section className="panel">
                    <div className="panel-head">
                      <strong>Agent 执行</strong>
                    </div>
                    <button className="lc-row" onClick={() => navigate('running')}>
                      <Icon name="bot" />
                      <span>运行中 · {running.length}</span>
                    </button>
                    <button className="lc-row" onClick={() => navigate('trace')}>
                      <Icon name="log" />
                      <span>运行诊断</span>
                    </button>
                  </section>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {submit && (
        <SubmitIssueModal
          projects={activeProjects}
          initialId={activeScope}
          onClose={() => {
            setSubmit(false);
            setRefresh((r) => r + 1);
          }}
        />
      )}
    </div>
  );
}
