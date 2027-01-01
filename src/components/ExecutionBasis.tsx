import { useEffect, useState } from 'react';
import {
  issueSourceMeta,
  listTestSessions,
  type ChangeRequest,
  type Issue,
  type WorktreeSession,
  type CodeAgentRunMeta,
  type TestSession,
} from '../services';

function criteriaOf(value?: string | null): { statement: string; verify?: string; id?: string }[] {
  try {
    const items = JSON.parse(value || '[]');
    if (!Array.isArray(items)) return [];
    return items.flatMap((c) =>
      typeof c?.statement === 'string' && c.statement.trim()
        ? [
            {
              statement: c.statement,
              verify: typeof c.verify === 'string' ? c.verify : undefined,
              id: typeof c.id === 'string' ? c.id : undefined,
            },
          ]
        : []
    );
  } catch {
    return [];
  }
}

function TestEvidence({ test }: { test: TestSession }) {
  let checks: { name: string; ok: boolean }[] = [];
  try {
    const data = JSON.parse(test.results_json).checks;
    if (Array.isArray(data))
      checks = data.filter((c) => typeof c?.name === 'string' && typeof c.ok === 'boolean');
  } catch {
    /* 早期记录可能只有摘要 */
  }
  const label =
    test.status === 'failed'
      ? '失败'
      : test.status === 'running'
        ? '检查中'
        : !checks.length
          ? '未验证'
          : checks.some((c) => !c.ok)
            ? '失败'
            : test.status === 'passed'
              ? '通过'
              : '未验证';
  return (
    <div>
      <strong>
        {test.started_at || test.completed_at || '时间未知'} · {test.trigger} · {label}
      </strong>
      {checks.length ? (
        checks.map((c, i) => (
          <div key={i} className="lc-line">
            <span className={'chip ' + (c.ok ? 'green' : 'red')}>{c.ok ? '通过' : '失败'}</span>
            {c.name}
          </div>
        ))
      ) : (
        <div>{label === '失败' ? test.summary : '无逐项检查结果'}</div>
      )}
    </div>
  );
}

export default function ExecutionBasis({
  cr,
  issue,
  session,
  runs,
}: {
  cr: ChangeRequest;
  issue?: Issue;
  session: WorktreeSession | null;
  runs: CodeAgentRunMeta[];
}) {
  const [open, setOpen] = useState(false);
  const [tests, setTests] = useState<TestSession[]>();
  const [error, setError] = useState('');
  const criteria = criteriaOf(issue?.acceptance_json);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setError('');
    setTests(undefined);
    listTestSessions(cr.project_id, cr.id)
      .then((data) => {
        if (alive) setTests(data);
      })
      .catch((e) => {
        if (alive) setError(String(e));
      });
    return () => {
      alive = false;
    };
  }, [open, cr.id, cr.project_id, cr.status]);
  return (
    <details className="panel lc-pad" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        任务执行依据 · {criteria.length ? '验收条件 ' + criteria.length : '验收条件待核对'} · 测试记录
      </summary>
      <div className="lc-stack lc-pad">
        <strong>
          {issue?.title} · {issueSourceMeta(issue?.source_type).label} · {issue?.source_ref || cr.issue_id}
        </strong>
        <div>
          变更 {cr.id} · 目标分支 {cr.target_branch || '未指定'}
        </div>
        {session && (
          <div>
            工作分支 {session.branch_name} · {session.started_at || '尚未开始'}{' '}
            {session.merge_commit && ' · 合并提交 ' + session.merge_commit}
          </div>
        )}
        {criteria.map((c, i) => (
          <div key={i}>
            {i + 1}. {c.statement} {c.verify && <small>验证方法 · {c.verify}</small>}
          </div>
        ))}
        <strong>Agent 执行记录</strong>
        {!runs.length && <small>暂无执行记录</small>}
        {runs.map((r) => (
          <div key={r.id}>
            {r.created_at} · {r.kind} {r.model} · {r.phase} · 退出码 {r.exit_code}
            {r.worktree_session_id && session && r.worktree_session_id !== session.id ? ' · 历史会话' : ''}
          </div>
        ))}
        <strong>本变更测试历史</strong>
        <small>按执行时间排列。历史检查与 Agent 退出码均不能证明本轮验收通过。</small>
        {error ? (
          <div role="alert">{error}</div>
        ) : !tests ? (
          '正在读取…'
        ) : tests.length ? (
          tests.map((t) => <TestEvidence key={t.id} test={t} />)
        ) : (
          '未验证 · 暂无关联测试'
        )}
      </div>
    </details>
  );
}
