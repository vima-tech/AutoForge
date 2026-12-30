import { useEffect, useState } from 'react';
import Callout from '../components/Callout';
import Icon from '../components/Icon';
import Select from '../components/Select';
import { listProjects, listProjectWorktrees, type Project, type WorktreeInfo } from '../services';

const phases: Record<string, string> = {
  running: '执行中',
  completed: '编码完成',
  merged: '已合并',
  failed: '执行失败',
  no_change: '无改动',
};

function size(bytes: number | null) {
  if (bytes === null) return '未知';
  const unit = bytes >= 2 ** 30 ? 3 : bytes >= 2 ** 20 ? 2 : bytes >= 1024 ? 1 : 0;
  return (bytes / 1024 ** unit).toFixed(unit ? 1 : 0) + ' ' + ['B', 'KiB', 'MiB', 'GiB'][unit];
}

export default function WorktreeSettings() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selection, setSelection] = useState('');
  const [revision, refresh] = useState(0);
  const [rows, setRows] = useState<WorktreeInfo[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setRows([]);
    async function read() {
      const list = await listProjects();
      if (!active) return;
      setProjects(list);
      const id = list.find((p) => p.id === selection)?.id ?? list[0]?.id;
      const result = id ? await listProjectWorktrees(id) : [];
      if (active) setRows(result);
    }
    read()
      .catch((e) => {
        if (active) setError(String(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selection, revision]);

  const project = projects.find((p) => p.id === selection) ?? projects[0];
  const pid = project?.id ?? '';
  const dev = project?.branch_dev;
  const total = rows.some((row) => row.bytes == null)
    ? null
    : rows.reduce((sum, row) => sum + (row.bytes ?? 0), 0);
  return (
    <div className="set-inner set-inner-wide rise">
      <div className="set-h">工作树</div>
      <div className="set-desc">
        查看流水线与外部开发任务。统计工作树内的文件大小，不含主仓和软链接指向的共享缓存。
      </div>
      <div className="cfg-card">
        <div className="field full">
          <label>项目</label>
          <Select
            value={pid}
            onChange={setSelection}
            options={projects.map((p) => ({ value: p.id, label: p.name }))}
            placeholder="选择项目"
          />
        </div>
      </div>
      <div className="panel" aria-busy={loading}>
        <div className="panel-head">
          <strong aria-live="polite">
            {loading
              ? '正在统计工作树…'
              : error
                ? '读取失败'
                : rows.length + ' 个工作树 · ' + (total === null ? '部分大小未知' : size(total))}
          </strong>
          <button className="btn btn-sm" disabled={loading} onClick={() => refresh((v) => v + 1)}>
            <Icon name="refresh" size={14} />
            刷新
          </button>
        </div>
        {error ? (
          <Callout tone="error">{error}</Callout>
        ) : (
          !loading &&
          (!rows.length ? (
            <div className="empty">{pid ? '当前项目没有关联工作树' : '请先添加项目'}</div>
          ) : (
            <div className="scroll" style={{ overflowX: 'auto' }}>
              <table className="data-table" style={{ whiteSpace: 'nowrap' }}>
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>来源</th>
                    <th style={{ textAlign: 'left' }}>任务与路径</th>
                    <th style={{ textAlign: 'left' }}>工作区状态</th>
                    <th className="num">领先提交</th>
                    <th className="num">文件大小</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.path}>
                      <td>
                        <span className="chip">{row.internal ? '内部' : '外部'}</span>
                      </td>
                      <td style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>
                        <strong>{row.task || row.branch || '游离 HEAD'}</strong>
                        {row.task && <div className="cfg-sub">{row.branch}</div>}
                        <div className="cfg-sub" style={{ userSelect: 'text' }}>
                          {row.path}
                        </div>
                      </td>
                      <td>
                        <span className={'chip ' + (row.state === '干净' ? 'green' : 'amber')}>
                          {row.state}
                        </span>
                        {row.session && <div className="cfg-sub">{phases[row.session] ?? row.session}</div>}
                      </td>
                      <td className="num">{row.ahead ?? '—'}</td>
                      <td className="num">{size(row.bytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))
        )}
      </div>
      {dev && rows.length > 0 && (
        <div className="set-desc">
          领先提交按本地记录的 origin/{dev} 计算。压缩合并会生成新提交，已合并的分支也可能显示领先。
          工作区干净仅表示没有检测到本地文件变更。
        </div>
      )}
    </div>
  );
}
