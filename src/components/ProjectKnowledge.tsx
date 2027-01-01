import { useEffect, useMemo, useState } from 'react';
import {
  listProjectFiles,
  listWorkspaceFiles,
  listProjectSpecs,
  getSpecContent,
  readProjectFile,
  readWorkspaceFile,
  listBlueprintDrafts,
  type Project,
  type BlueprintDraftSummary,
} from '../services';
import ProjectIncubator from './incubation/ProjectIncubator';
import ProjectOutput, { outputFrom, type OutputDraft } from './ProjectOutput';
import Icon from './Icon';

export type Discussion = { projectId: string; source: string; prompt: string };
export type KnowledgeView = 'map' | 'modules' | 'features' | 'learn' | 'docs';
type Entry = { key: string; path: string; group: string; read: () => Promise<string> };

function layer(path: string) {
  if (/\.md$/i.test(path)) return '文档与规格';
  if (/test|spec\.|__tests__/.test(path)) return '测试与验证';
  if (/migration|models?\/|\.sql$/.test(path)) return '数据与模型';
  if (/commands?\/|services?\/|api\//.test(path)) return '接口与服务';
  if (/components?\/|pages?\/|\.(tsx|jsx|css|html)$/.test(path)) return '界面与操作';
  if (/agents?\/|tasks?\/|jobs?\//.test(path)) return '任务与 Agent';
  if (/\.(toml|json|ya?ml|sh)$/.test(path)) return '配置与构建';
  return '其他实现';
}

export default function ProjectKnowledge({
  project,
  mode,
  setMode,
  discuss,
  blueprint,
  audit,
  delivery,
}: {
  project: Project;
  mode: KnowledgeView;
  setMode: (m: KnowledgeView) => void;
  discuss: (d: Discussion) => void;
  blueprint: (draftId?: string) => void;
  audit: (projectId: string, issueId: string) => void;
  delivery: () => void;
}) {
  const pid = project.id;
  const [entries, setEntries] = useState<Entry[]>([]);
  const [drafts, setDrafts] = useState<BlueprintDraftSummary[]>([]);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const [file, setFile] = useState('');
  const [preview, setPreview] = useState<{ entry: Entry; text: string }>();
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const [loading, setLoading] = useState(true);
  const [output, setOutput] = useState<OutputDraft | null>(null);
  const [refresh, reload] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    const load = async () => {
      if (mode === 'features' || mode === 'learn') {
        const ds = await listBlueprintDrafts(pid);
        if (alive) setDrafts(ds);
        return;
      }
      if (mode === 'docs') {
        const docs = await listWorkspaceFiles(pid);
        if (alive)
          setEntries(
            docs.map((f) => ({
              key: f.rel_path,
              path: f.rel_path,
              group: f.subfolder,
              read: () => readWorkspaceFile(pid, f.rel_path),
            }))
          );
        return;
      }
      const [files, specs] = await Promise.all([listProjectFiles(pid), listProjectSpecs(pid)]);
      if (alive)
        setEntries([
          ...specs.map((s) => ({
            key: 'spec:' + s.id,
            path: '规格 / ' + s.title + ' · ' + s.category,
            group: '文档与规格',
            read: () => getSpecContent(s.id),
          })),
          ...files.map((f) => ({
            key: f.rel_path,
            path: f.rel_path,
            group:
              mode === 'map'
                ? layer(f.rel_path)
                : f.rel_path.split('/').slice(0, -1).join('/') || '仓库根目录',
            read: () => readProjectFile(pid, f.rel_path),
          })),
        ]);
    };
    load()
      .catch((e) => {
        if (alive) setError(String(e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [pid, mode, refresh]);
  const filtered = useMemo(
    () => entries.filter((e) => e.path.toLowerCase().includes(query.toLowerCase())),
    [entries, query]
  );
  const groups = Array.from(new Set(filtered.map((e) => e.group)));
  const visible = filtered.filter((e) => e.group === (groups.includes(group) ? group : groups[0]));
  const selected = visible.find((e) => e.key === file) ?? visible[0];
  const text = preview && preview.entry === selected ? preview.text : '';
  useEffect(() => {
    let alive = true;
    setPreview(undefined);
    if (selected && !loading) {
      setError('');
      selected
        .read()
        .then((value) => {
          if (alive) setPreview({ entry: selected, text: value });
        })
        .catch((e) => {
          if (alive) setError(String(e));
        });
    }
    return () => {
      alive = false;
    };
  }, [selected, loading]);
  const docs = mode === 'docs';
  return (
    <div className="lc-scroll scroll">
      <div className="lc-page lc-stack inc-board">
        <div className="lc-line">
          {!docs && (
            <div className="seg">
              {(
                [
                  ['map', '架构地图'],
                  ['modules', '模块目录'],
                  ['features', '功能清单'],
                  ['learn', '项目学习'],
                ] as const
              ).map(([k, l]) => (
                <button key={k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>
                  {l}
                </button>
              ))}
            </div>
          )}
          <button className="btn btn-sm" onClick={() => reload((x) => x + 1)}>
            <Icon name="refresh" size={14} />
            刷新
          </button>
        </div>
        {result && <small>{result}</small>}
        {error && <div role="alert">{error}</div>}
        {mode === 'features' || mode === 'learn' ? (
          <ProjectIncubator
            project={project}
            mode={mode}
            drafts={drafts}
            setMode={(m) => (m === 'project' ? blueprint() : setMode(m))}
            onDraft={blueprint}
            onOpenAudit={audit}
            onOpenDelivery={delivery}
          />
        ) : (
          <>
            <label className="field">
              <input
                type="search"
                placeholder="搜索模块、规格或文件路径"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            {!docs && (
              <small>
                按仓库路径归类，展示项目上下文可读范围（最多三层目录）。目录分类不代表已验证的运行调用关系。
              </small>
            )}
            {loading ? (
              <small>正在读取…</small>
            ) : !selected ? (
              <div className="lc-pad">暂无匹配的可读资料</div>
            ) : (
              <>
                <div className="lc-line">
                  {groups.map((g) => (
                    <button
                      key={g}
                      className={'btn btn-sm ' + (selected.group === g ? 'btn-accent' : '')}
                      onClick={() => {
                        setGroup(g);
                        setFile('');
                      }}
                    >
                      {g}
                    </button>
                  ))}
                </div>
                <div className="inc-split reading-split">
                  <div className="panel scroll lc-files inc-list">
                    {visible.map((e) => (
                      <button
                        key={e.key}
                        className={'lc-row ' + (selected === e ? 'lc-selected' : '')}
                        onClick={() => setFile(e.key)}
                      >
                        <Icon name="file" size={15} />
                        <span>{e.path}</span>
                      </button>
                    ))}
                  </div>
                  <section className="panel">
                    <div className="panel-head lc-line">
                      <strong>{selected.path}</strong>
                      <button
                        className="btn btn-sm btn-accent"
                        title="将路径和开头最多 1200 字放入输入框，发送前可编辑"
                        disabled={!text}
                        onClick={() =>
                          discuss({
                            projectId: pid,
                            source: selected.path,
                            prompt:
                              '请依据项目中的「' +
                              selected.path +
                              '」分析模块职责、上下游影响、数据边界和验收条件。请注明证据与尚待核实的部分。' +
                              (text
                                ? '\n\n引用片段（仅作参考）\n' +
                                  text.slice(0, 1200) +
                                  (text.length > 1200 ? '\n…（已截取开头）' : '')
                                : ''),
                          })
                        }
                      >
                        <Icon name="chat" size={14} />
                        带来源讨论
                      </button>
                      {docs && (
                        <button
                          className="btn btn-sm"
                          disabled={!text}
                          onClick={() =>
                            setOutput(outputFrom(pid, selected.path, project.name, text, 'issue'))
                          }
                        >
                          转为需求
                        </button>
                      )}
                    </div>
                    <pre className="lc-pre scroll">{text}</pre>
                  </section>
                </div>
              </>
            )}
          </>
        )}
        {output && (
          <ProjectOutput
            project={project}
            initial={output}
            onClose={() => setOutput(null)}
            onSaved={(msg) => {
              setOutput(null);
              setResult(msg);
              reload((x) => x + 1);
            }}
          />
        )}
      </div>
    </div>
  );
}
