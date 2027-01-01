import Delivery from './Delivery';
import ProjectIncubator from '../components/incubation/ProjectIncubator';
import React, { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon';
import { ConfirmDialog } from '../components/Modal';
import Toast, { type ToastData } from '../components/Toast';
import BlueprintStudio, { DISPLAY_STATUS } from '../components/BlueprintStudio';
import { listProjects, listBlueprintDrafts, deleteBlueprintDraft, type Project, type BlueprintDraftSummary } from '../services';

/**
 * 孵化台 —— 把多条「大需求改动」梳理成 PRD/规格/任务，并一键「编码开发」直接实现。
 * 列表视图（多需求 + 状态）↔ 详情视图（BlueprintStudio 工作台）。每条大需求 = 一个草稿；
 * 编码开发后落为 issue + CR，状态（编码中/待审核/已实现）回链到卡片。
 */
export default function BlueprintPage({ target, initialId, onSelect, onTargetConsumed, onOpenAudit, onOpenDelivery }: {
  initialId:string; onSelect:(id:string)=>void;
  target?: { projectId: string; draftId?:string; projectMode?:boolean } | null;
  onTargetConsumed?: () => void;
  onOpenAudit?: (projectId: string, issueId: string) => void;
  onOpenDelivery?: (projectId: string, opts?: { stage?: string; draftId?: string }) => void;
}) {
  const [mode, setMode] = useState<'quick' | 'project' | 'features' | 'learn'>(() => {
    const saved = sessionStorage.getItem('AutoForge:incubator');
    return saved === 'project' ? saved : 'quick';
  });
  useEffect(() => { sessionStorage.setItem('AutoForge:incubator', mode); }, [mode]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeId, setActiveId] = useState<string | null>(initialId||null);
  const [design,setDesign]=useState(false);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [drafts, setDrafts] = useState<BlueprintDraftSummary[]>([]);
  const [loadingDrafts, setLoadingDrafts] = useState(false);
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [projOpen, setProjOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<BlueprintDraftSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [toast, setToast] = useState<ToastData | null>(null);
  const projRef = useRef<HTMLDivElement>(null);

  const active = projects.find(p => p.id === activeId) ?? null;
  const inDetail = isNew || !!selectedDraftId;

  const loadProjects = async () => {
    setLoadingProjects(true);
    try {
      const ps = await listProjects();
      setProjects(ps);
      setActiveId(prev => prev && ps.some(p => p.id === prev) ? prev : (ps[0]?.id ?? null));
    } catch { /* keep empty */ }
    finally { setLoadingProjects(false); }
  };
  const draftRequest = useRef(0);
  const loadDrafts = async (pid: string) => {
    const request = ++draftRequest.current;
    setLoadingDrafts(true);
    try {
      const data = await listBlueprintDrafts(pid);
      if (request === draftRequest.current) setDrafts(data);
    } catch { if (request === draftRequest.current) setDrafts([]); }
    finally { if (request === draftRequest.current) setLoadingDrafts(false); }
  };

  useEffect(() => { void loadProjects(); }, []);
  useEffect(() => { setDrafts([]); if (activeId) void loadDrafts(activeId); }, [activeId]);

  // 跨页深链：Projects「项目蓝图」按钮 → 选中该项目并回到列表。
  useEffect(() => {
    if (!target) return;
    setActiveId(target.projectId);
    setMode(target.projectMode?'project':'quick');
    setSelectedDraftId(target.draftId||null); setIsNew(false);
    onTargetConsumed?.();
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!projOpen) return;
    const h = (e: PointerEvent) => { if (e.target instanceof Node && projRef.current?.contains(e.target)) return; setProjOpen(false); };
    document.addEventListener('pointerdown', h);
    return () => document.removeEventListener('pointerdown', h);
  }, [projOpen]);

  const backToList = () => { setSelectedDraftId(null); setIsNew(false); if (activeId) void loadDrafts(activeId); };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try { await deleteBlueprintDraft(deleteTarget.id); setDeleteTarget(null); if (activeId) await loadDrafts(activeId); }
    catch (e) { setToast({ msg: String(e), tone: 'error' }); }
    finally { setDeleting(false); }
  };

  // ── 详情视图：工作台 ──
  if(design&&active)return <div className="content">
    <div className="lc-line lc-pad"><button className="btn btn-sm" onClick={()=>setDesign(false)}><Icon name="chevLeft" size={14}/>返回孵化</button><strong>{active.name} · 原型设计</strong></div>
    <Delivery project={active} initialStage="design" draftId={selectedDraftId||undefined}/>
  </div>;
  if (inDetail && active) {
    return (
      <BlueprintStudio
        key={selectedDraftId ?? 'new'}
        project={active}
        draftId={selectedDraftId}
        isNew={isNew}
        onBack={backToList}
        onChanged={(newId) => { if (newId) { setSelectedDraftId(newId); setIsNew(false); } if (activeId) void loadDrafts(activeId); }}
        onOpenAudit={onOpenAudit}
        onOpenDelivery={()=>setDesign(true)}
      />
    );
  }

  // ── 列表视图 ──
  return (
    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      {/* 头栏：孵化台标识 + 紧凑项目选择器 + 新建需求 */}
      <div className="audit-top audit-head-main" style={{ flexWrap: 'wrap', height: 'auto', minHeight: 'var(--head-h)', rowGap: 'var(--btn-sm-py)' }}>
        <div className="eyebrow" style={{ fontSize: 'var(--text-heading)' }}>
          <span className="en">INCUBATOR</span><span className="cn">· 需求孵化台</span>
        </div>
        <div style={{ position: 'relative' }} ref={projRef}>
          {active ? (
            <button
              type="button"
              className={'proj-select-inline' + (projOpen ? ' open' : '')}
              onClick={() => setProjOpen(o => !o)}
              title={active.description ? `${active.name} · ${active.description}` : active.name}
            >
              <span className="proj-select-inline-logo">{active.name[0]}</span>
              <span className="proj-select-inline-name">{active.name}</span>
              <Icon name="chevDown" size={13} style={{ color: 'var(--text-3)', flexShrink: 0, transition: 'transform .15s', transform: projOpen ? 'rotate(180deg)' : 'none' }} />
            </button>
          ) : (
            <span style={{ fontSize: 'var(--text-label)', color: 'var(--text-3)' }}>{loadingProjects ? '载入项目…' : '暂无项目'}</span>
          )}
          {projOpen && (
            <div className="mention-pop" style={{ left: 0, right: 'auto', top: 'calc(100% + 6px)', bottom: 'auto', minWidth: 240, maxWidth: 340, marginBottom: 0, maxHeight: 360, overflowY: 'auto' }}>
              {projects.map(p => (
                <div key={p.id} className="mention-row" onClick={() => { setActiveId(p.id); onSelect(p.id); setProjOpen(false); }}>
                  <div className="proj-logo" style={{ background: 'var(--ember)', color: 'var(--on-ember)', width: 26, height: 26, fontSize: 'var(--text-label)', borderRadius: 7 }}>{p.name[0]}</div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="nm" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>{p.name}{p.id === activeId && <span style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--ember)', display: 'inline-block' }} />}</div>
                    <div className="rl">{p.description || p.slug}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="seg inc-wrap">
          {([['quick', '快速孵化'], ['project', '项目孵化']] as const).map(([key, name]) =>
            <button key={key} className={mode === key ? 'on' : ''} onClick={() => setMode(key)}>{name}</button>
          )}
        </div>
        <button className="btn btn-sm" disabled={!active} onClick={()=>setDesign(true)}><Icon name="palette" size={14}/>原型设计</button>
        {mode === 'quick' && <button className="btn btn-primary btn-sm" style={{ marginLeft: 'auto' }} disabled={!active} onClick={() => { setIsNew(true); setSelectedDraftId(null); }}>
          <Icon name="plus" size={14} />新建需求改动
        </button>}
      </div>

      {/* 需求卡片列表 */}
      <div className="scroll" style={{ flex: 1, overflowY: 'auto' }}>
        <div className="blueprint-grid-wrap">
        {!active ? (
          <div className="empty"><Icon name="layers" size={40} style={{ opacity: .3 }} /><div>先在「项目管理」添加一个项目</div></div>
        ) : mode !== 'quick' ? (
          <ProjectIncubator key={active.id} project={active} mode={mode} setMode={setMode}
            drafts={drafts.filter(d => d.project_id === active.id)} onDraft={setSelectedDraftId} onOpenAudit={onOpenAudit} onOpenDelivery={onOpenDelivery} />
        ) : loadingDrafts ? (
          <div className="empty"><Icon name="refresh" size={26} style={{ opacity: .4 }} /><div>载入需求…</div></div>
        ) : drafts.length === 0 ? (
          <div className="empty" style={{ gap: 12 }}>
            <Icon name="layers" size={40} style={{ opacity: .3 }} />
            <div>还没有大需求改动。点右上角「新建需求改动」，把一段大需求炼成 PRD / 规格 / 任务并一键编码。</div>
          </div>
        ) : (
          <div className="blueprint-grid">
            {drafts.map(d => {
              const st = DISPLAY_STATUS[d.display_status] ?? DISPLAY_STATUS.drafting;
              return (
                <div key={d.id} className="panel draft-card" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}
                  onClick={() => { setSelectedDraftId(d.id); setIsNew(false); }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <div style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 'var(--text-title)', lineHeight: 'var(--leading-snug, 1.3)' }}>{d.title || '未命名需求'}</div>
                    <span className={'chip ' + st.chip} style={{ fontSize: 'var(--text-micro)', flexShrink: 0 }}>{st.label}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 'var(--text-caption)', color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Icon name="layers" size={12} />{d.spec_count} 规格</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Icon name="list" size={12} />{d.task_count} 任务</span>
                    <div style={{ flex: 1 }} />
                    {d.display_status === 'drafting' && (
                      <button className="icon-btn" style={{ width: 26, height: 26, color: 'var(--red)' }}
                        onClick={e => { e.stopPropagation(); setDeleteTarget(d); }} title="删除该需求草稿">
                        <Icon name="trash" size={12} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        </div>
      </div>

      {deleteTarget && (
        <ConfirmDialog
          title="删除需求改动"
          message={<>确定删除「<b style={{ color: 'var(--text)' }}>{deleteTarget.title || '未命名需求'}</b>」？其 PRD / 规格 / 任务草稿与对话历史将一并删除，且不可恢复。</>}
          confirmLabel={deleting ? '删除中…' : '删除'}
          busy={deleting}
          onConfirm={confirmDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
      <Toast data={toast} onClose={() => setToast(null)} />
    </div>
  );
}
