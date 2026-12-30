import { useMemo, useState } from 'react';
import { incubation } from '../../services';
import type { View, Preview, Input, Board } from '../../services/incubation';
import Modal from '../Modal';
import { compare, label, merge, names } from './board';

export async function readInput(file: File, kind: string): Promise<Input> {
  if (file.size > 8388608) throw Error(file.name + ' 超过 8 MB');
  const data = await new Promise<string>((ok, fail) => {
    const reader = new FileReader();
    reader.onload = () => ok(String(reader.result).split(',')[1]);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(file);
  });
  return { name: file.webkitRelativePath || file.name, kind, data };
}
export function ImportPanel({ pid, onPreview }: { pid: string; onPreview: (p: Preview) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [paths, setPaths] = useState('');
  const [paste, setPaste] = useState('');
  const [name, setName] = useState('摘录.md');
  const [kind, setKind] = useState('资料');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function read() {
    setBusy(true);
    setError('');
    try {
      const selected = paste.trim() ? [...files, new File([paste], name)] : files;
      if (selected.reduce((a, f) => a + f.size, 0) > 8388608) throw Error('本批超过 8 MB，请分批预览');
      const list: Input[] = paths
        .split('\n')
        .filter((s) => s.trim())
        .map((s) => ({ name: s.trim(), kind }));
      for (const file of selected) list.push(await readInput(file, kind));
      onPreview(await incubation.preview(pid, list));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="inc-stack panel inc-pad">
      <div className="inc-bar">
        <strong>导入项目资料</strong>
        <span>每批 8 MB 以内 · 仅保存到当前项目，保留原件</span>
        <button
          className="btn btn-sm inc-end"
          disabled={busy || (!files.length && !paths.trim() && !paste.trim())}
          onClick={read}
        >
          {busy ? '解析中…' : '预览导入'}
        </button>
      </div>
      <div className="inc-grid">
        <div className="field">
          <label>从本机选择文件</label>
          <input
            aria-label="文件"
            type="file"
            multiple
            accept=".csv,.tsv,.json,.xlsx,.xlsm,.md,.markdown,.txt"
            onChange={(e) => setFiles(Array.from(e.target.files || []))}
          />
          <label>或填写仓库内路径，每行一个</label>
          <textarea
            aria-label="项目路径"
            rows={3}
            placeholder={
              'docs/products/his/requirements.csv\ndocs/products/his/packages/index.json\ndocs/products/his/pages.csv'
            }
            value={paths}
            onChange={(e) => setPaths(e.target.value)}
          />
        </div>
        <div className="field">
          <label>粘贴清单或对话摘录 · 用文件名区分来源</label>
          <input aria-label="摘录文件名" value={name} onChange={(e) => setName(e.target.value)} />
          <div className="seg">
            {['资料', '用户决定', 'Agent 建议', '已发接口', '冲突'].map((k) => (
              <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
                {k}
              </button>
            ))}
          </div>
          <textarea
            aria-label="摘录"
            placeholder="粘贴原话、约束或 CSV。历史指令不会启动任务。"
            rows={3}
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
          />
        </div>
      </div>
      {error && <div className="inc-warn">{error}</div>}
    </div>
  );
}

export function ComparePanel({
  view,
  preview,
  title,
  all,
  close,
  save,
  busy,
  error,
}: {
  view: View;
  preview: Preview;
  title: string;
  all: boolean;
  close: () => void;
  save: (board: Board) => void;
  busy: boolean;
  error: string;
}) {
  const rows = useMemo(() => compare(view, preview.board, all), [view, preview, all]);
  const [picked, setPicked] = useState(new Set<string>());
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(60);
  const visible = rows.filter(
    (d) => (!filter || filter === d.state) && JSON.stringify(d).toLowerCase().includes(query.toLowerCase()),
  );
  const [active, setActive] = useState('');
  const cur = visible.find((d) => d.key === active) || visible[0];
  const selectable = visible.filter((d) => !d.blocked);
  function toggle(keys: string[], add: boolean) {
    const next = new Set(picked);
    keys.forEach((k) => (add ? next.add(k) : next.delete(k)));
    setPicked(next);
  }
  return (
    <Modal
      title={title + ' · 版本 ' + view.revision}
      width="var(--doc-wide)"
      onClose={close}
      busy={busy}
      footer={
        <>
          <span className="inc-warn" role="alert">
            {error}
          </span>
          <button className="btn" onClick={close} disabled={busy}>
            取消
          </button>
          <button
            className="btn btn-primary"
            disabled={!picked.size || busy}
            onClick={() => save(merge(view.board, rows, picked))}
          >
            {all ? '确认导入' : '采纳所选'} {picked.size} 项
          </button>
        </>
      }
    >
      <div className="inc-stack">
        <span>未提供的内容继续保留。变化项请逐条核对，替换前请检查责任、锁定及人工决定。此处不会创建工单。</span>
        {!!(preview.counts.length + preview.notices.length) && (
          <details>
            <summary>
              读取 {preview.counts.length} 份文件或工作表 · 解析说明 {preview.notices.length} 条
            </summary>
            <div className="inc-scroll">
              {preview.counts.map(([name, count], i) => (
                <div key={i}>
                  {name} · {count} 行
                </div>
              ))}
              {preview.notices.map((s, i) => (
                <div key={i}>{s}</div>
              ))}
            </div>
          </details>
        )}
        <span>
          本次包含 {preview.board.items.length} 条需求、{preview.board.packages.length} 个开发包、
          {preview.board.sources.length} 条资料，排除 {preview.board.items.filter((r) => r.excluded).length}{' '}
          条，未解析 {preview.board.sources.filter((s) => s.kind === '待核原行').length} 行。
        </span>
        <div className="inc-bar">
          {['', ...new Set(rows.map((d) => d.state))].map((s) => (
            <button
              key={s}
              className={'btn btn-sm ' + (filter === s ? 'btn-accent' : '')}
              onClick={() => setFilter(s)}
            >
              {s || '全部'} {s ? rows.filter((d) => d.state === s).length : rows.length}
            </button>
          ))}
          <div className="field">
            <input placeholder="搜索编号、内容或来源" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <button
            className="btn btn-sm"
            onClick={() =>
              toggle(
                selectable.filter((d) => !d.before).map((d) => d.key),
                true,
              )
            }
          >
            选中筛选内新增项
          </button>
          <button className="btn btn-sm" onClick={() => setPicked(new Set())}>
            清空
          </button>
        </div>
        <div className="inc-grid">
          <div className="inc-scroll">
            {visible.slice(0, limit).map((d) => (
              <div className={'inc-line ' + (d === cur ? 'on' : '')} key={d.key}>
                <input
                  type="checkbox"
                  aria-label={d.key}
                  disabled={d.blocked}
                  checked={picked.has(d.key)}
                  onChange={(e) => toggle([d.key], e.target.checked)}
                />
                <button onClick={() => setActive(d.key)}>
                  {d.state} · {names[d.group]} · {d.item.id}
                  <div className="inc-clip">{label(d.item)}</div>
                </button>
              </div>
            ))}
            {visible.length > limit && (
              <button className="btn" onClick={() => setLimit(limit + 100)}>
                显示更多
              </button>
            )}
          </div>
          {cur && (
            <div className="inc-stack inc-scroll">
              {cur.before && (
                <>
                  <strong>原内容</strong>
                  <pre>{JSON.stringify(cur.before, null, 2)}</pre>
                </>
              )}
              <strong>{cur.state === '未提供' ? '保留内容' : '本次内容'}</strong>
              <pre>{JSON.stringify(cur.item, null, 2)}</pre>
              <span>
                关联包{' '}
                {view.board.packages
                  .filter((p) =>
                    [...p.requirements, ...p.joint, ...p.depends, ...p.verified, ...p.completion_depends].includes(
                      cur.item.id,
                    ),
                  )
                  .map((p) => p.id)
                  .join('、') || '无'}
              </span>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
