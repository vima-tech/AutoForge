import React, { useState, useEffect, useCallback, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import Icon from './components/Icon';
import logoUrl from './assets/logo.png';
import { MeAvatar } from './components/Avatar';
import { Workspace, type WorkspaceView, type IssueLink } from './pages/Workspace';
import type { Discussion } from './components/ProjectKnowledge';
import type { ProjectLocation } from './pages/Projects';
import ConversationsPage from './pages/Conversations';
import AuditPage from './pages/Audit';
import ProjectsPage from './pages/Projects';
import BlueprintPage from './pages/Blueprint';

import SettingsPage from './pages/Settings';

import QuickCapture from './components/QuickCapture';
import OperatorPanel from './components/OperatorPanel';
import Toast, { type ToastData } from './components/Toast';
import { loadOperator } from './operator';
import { getSystemHealth, getSystemResources, checkClaudeAuth, getBadgeCounts, unreadNotificationCount, getChangeRequest, getIssue, type SystemHealth, type SystemResources } from './services';
import { THEME_STORAGE_KEY, RAIL_STORAGE_KEY, DENSITY_STORAGE_KEY, FONT_SIZE_STORAGE_KEY, FONT_SIZE_CHANGED_EVENT, FONT_SIZE_STEP, FONT_SIZE_DEFAULT, QUICK_CAPTURE_SHORTCUT_KEY, VOICE_INPUT_SHORTCUT_KEY, SHORTCUT_CHANGED_EVENT, RES_MONITOR_KEY, RES_MONITOR_CHANGED_EVENT, applyRailMode, applyDensity, applyFontSize, clampFontSize, oppositeMode, parseRailMode, parseDensity, parseFontSize, parseResMonitor, parseTheme, themeIdOf, parseQuickCaptureShortcut, parseVoiceInputShortcut, comboMatchesEvent, formatCombo, type ThemeSelection, type QuickCaptureShortcut } from './theme';
import { triggerVoiceInput } from './lib/voiceInput';

type Page = WorkspaceView | 'projects' | 'audit' | 'chat' | 'settings';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const win = () => getCurrentWindow();

// 资源占用配色：高负载用语义状态色（≥90% 危险红 / ≥75% 进行中琥珀），其余沿用次要文本色。
function resBadgeColor(pct: number): string {
  if (pct >= 90) return 'var(--red)';
  if (pct >= 75) return 'var(--amber)';
  return 'var(--text-2)';
}

// ---- Traffic light buttons ----
function TrafficLights({ maximized, setMaximized }: { maximized: boolean; setMaximized: (v: boolean) => void }) {
  // stopPropagation on mousedown prevents startDragging from firing
  const stopDrag = (e: React.MouseEvent) => e.stopPropagation();

  return (
    <div className="traffic">
      <button
        className="traffic-btn r"
        title="关闭"
        onMouseDown={stopDrag}
        onClick={() => isTauri && win().close()}
      >
        <Icon name="winClose" size={8} />
      </button>
      <button
        className="traffic-btn y"
        title="最小化"
        onMouseDown={stopDrag}
        onClick={() => isTauri && win().minimize()}
      >
        <Icon name="winMinimize" size={8} />
      </button>
      <button
        className={'traffic-btn g' + (maximized ? ' restore' : '')}
        title={maximized ? '还原' : '最大化'}
        onMouseDown={stopDrag}
        onClick={async () => {
          if (!isTauri) return;
          await win().toggleMaximize();
          setMaximized(await win().isMaximized());
        }}
      >
        <Icon name={maximized ? 'winRestore' : 'winMaximize'} size={9} />
      </button>
    </div>
  );
}

// ---- Titlebar drag / double-click maximize ----
// Double-click is detected at mousedown level because startDragging() captures
// the mouse pointer on Linux/WebKitGTK, preventing the dblclick event from
// ever reaching the webview.
let lastTitlebarDown = 0;

function handleTitlebarMouseDown(e: React.MouseEvent<HTMLDivElement>) {
  if ((e.target as HTMLElement).closest('button, a, input')) return;
  if (!isTauri) return;
  const now = Date.now();
  if (now - lastTitlebarDown < 400) {
    lastTitlebarDown = 0;
    win().toggleMaximize();
    return;
  }
  lastTitlebarDown = now;
  win().startDragging();
}

// ---- Logo ----
function ForgeLogo({ size = 38 }: { size?: number }) {
  return (
    <img
      src={logoUrl}
      width={size}
      height={size}
      alt="AutoForge"
      style={{ borderRadius: size * 0.29, display: 'block' }}
      draggable={false}
    />
  );
}

const NAV: { id: Page; name: string; ic: string }[] = [
  { id:'home', name:'工作台', ic:'home' },
  { id:'issues', name:'需求', ic:'inbox' },
  { id:'projects', name:'项目', ic:'box' },
  { id:'chat', name:'会议室', ic:'chat' },
];

export default function App() {
  const [showQuick, setShowQuick] = useState(false);
  // 经语音快捷键兜底打开速录念头时置真，让速录面板挂载后自动起录。
  const [quickAutoVoice, setQuickAutoVoice] = useState(false);
  const [quickShortcut, setQuickShortcut] = useState<QuickCaptureShortcut>(
    () => parseQuickCaptureShortcut(localStorage.getItem(QUICK_CAPTURE_SHORTCUT_KEY)),
  );
  const [voiceShortcut, setVoiceShortcut] = useState<QuickCaptureShortcut>(
    () => parseVoiceInputShortcut(localStorage.getItem(VOICE_INPUT_SHORTCUT_KEY)),
  );
  const [showOperator, setShowOperator] = useState(false);
  const [scaleToast, setScaleToast] = useState<ToastData | null>(null);
  const [notifUnread, setNotifUnread] = useState(0);
  const [page,  setPage]  = useState<Page>(() => {
    const saved = sessionStorage.getItem('AutoForge:page') as Page | 'delivery' | null;
    if(saved==='delivery')return 'projects';
    return saved && ['home','running','trace','overview','issues','triage','chat','projects','blueprint','settings'].includes(saved)?saved:'home';
  });
  const [scope,setScope]=useState('');
  const [location,move]=useState<ProjectLocation>({projectId:'',tab:'info',query:''});
  const [discussion,setDiscussion]=useState<Discussion|null>(null);
  const [projectDiscussion,setProjectDiscussion]=useState(false);
  const [returnPage,setReturnPage]=useState<Page>('home');
  const context=page==='audit'?returnPage:page;
  const activeNav=['issues','triage','blueprint'].includes(context)?'issues':['home','running','overview','trace'].includes(context)?'home':context;
  function navigate(next:Page){
    setProjectDiscussion(false);setPage(next);setAuditTarget(null);setAuditStage(null);setAuditOpenLedger(false);setDiscussion(null);setBlueprintTarget(null);
    sessionStorage.setItem('AutoForge:page',next);
  }
  function showProject(next:ProjectLocation) {
    move(next);setScope(next.projectId);navigate('projects');
  }
  const [theme, setTheme] = useState<ThemeSelection>(() => parseTheme(localStorage.getItem(THEME_STORAGE_KEY)));
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [resMonEnabled, setResMonEnabled] = useState(() => parseResMonitor(localStorage.getItem(RES_MONITOR_KEY)));
  const [resources, setResources] = useState<SystemResources | null>(null);
  const [badges, setBadges] = useState({ chat: 0, audit: 0 });
  // Window maximize state drives the .os-window shadow gutter (collapse it when maximized).
  const [maximized, setMaximized] = useState(false);
  // Cross-page jump target: Dashboard → Audit (an issue to open in 功能审计).
  const [auditTarget, setAuditTarget] = useState<IssueLink | null>(null);
  // 通知导航请求自动打开「全量需求总账」弹窗（新需求录入）。
  const [auditOpenLedger, setAuditOpenLedger] = useState(false);
  // 主页完整流水线节点跳转：按项目 + 环节定位功能审计视图（gate 或总账筛选）。
  const [auditStage, setAuditStage] = useState<{ projectId: string; stage: string } | null>(null);
  const goToAudit = useCallback((target: IssueLink) => {
    setReturnPage(context);setAuditStage(null);
    setAuditTarget(target);
    setPage('audit');
    sessionStorage.setItem('AutoForge:page', 'audit');
  }, [context]);
  const goToAuditStage = useCallback((projectId: string, stage: string) => {
    setReturnPage(context);setAuditTarget(null);
    setAuditStage({ projectId, stage });
    setPage('audit');
    sessionStorage.setItem('AutoForge:page', 'audit');
  }, [context]);
  const [blueprintTarget,setBlueprintTarget]=useState<{projectId:string;draftId?:string;projectMode?:boolean}|null>(null);
  function goToBlueprint(projectId:string,draftId?:string,projectMode=false) {
    navigate('blueprint');setScope(projectId);setBlueprintTarget({projectId,draftId,projectMode});
  }

  // 通知收件箱跳转：切到目标页；若带 ref（CR/需求），解析为 { projectId, issueId }
  // 设进 auditTarget，由审计页 target effect 自动切换审核需求/代码闸口并选中该需求。
  const navigateFromNotification = useCallback(
    async (p: 'audit' | 'delivery' | 'chat', opts?: { openLedger?: boolean; ref?: { kind: 'cr' | 'issue'; id: string } }) => {
      if(p==='delivery'){showProject({projectId:'',tab:'info',query:''});return}
      setReturnPage(context);navigate(p);
      if (opts?.openLedger) setAuditOpenLedger(true);
      if (p === 'audit' && opts?.ref) {
        try {
          if (opts.ref.kind === 'cr') {
            const cr = await getChangeRequest(opts.ref.id);
            setAuditTarget({ projectId: cr.project_id, issueId: cr.issue_id, crId: cr.id });
          } else {
            const iss = await getIssue(opts.ref.id);
            if (iss) setAuditTarget({ projectId: iss.project_id, issueId: iss.id });
          }
        } catch { /* 解析失败则仅停在审计页，不强制选中 */ }
      }
    },
    [context],
  );

  const refreshNotifUnread = useCallback(() => {
    unreadNotificationCount().then(setNotifUnread).catch(() => { /* keep stale */ });
  }, []);

  const badgeRefreshInFlight = useRef(false);
  const refreshBadges = useCallback(async () => {
    if (badgeRefreshInFlight.current) return;
    badgeRefreshInFlight.current = true;
    try {
      const counts = await getBadgeCounts();
      setBadges({ chat: counts.chat_unread, audit: counts.audit_pending });
    } catch {
      // ignore — badges stay stale rather than crashing
    } finally {
      badgeRefreshInFlight.current = false;
    }
  }, []);

  // Moved out of the Tauri event effect so the useRef guard survives
  // React StrictMode's double-invocation (local variables inside the effect
  // get two separate copies and can't block concurrent calls).
  const healthInFlight = useRef(false);
  const refreshHealth = useCallback(() => {
    if (healthInFlight.current) return;
    healthInFlight.current = true;
    getSystemHealth()
      .then(h => { setHealth(h); })
      .catch(() => setHealth(null))
      .finally(() => { healthInFlight.current = false; });
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme.mode);
    document.documentElement.setAttribute('data-palette', theme.palette);
    localStorage.setItem(THEME_STORAGE_KEY, themeIdOf(theme));
  }, [theme]);

  // Apply persisted nav-rail, UI density, & font size preferences on startup.
  useEffect(() => {
    applyRailMode(parseRailMode(localStorage.getItem(RAIL_STORAGE_KEY)));
    applyDensity(parseDensity(localStorage.getItem(DENSITY_STORAGE_KEY)));
    applyFontSize(parseFontSize(localStorage.getItem(FONT_SIZE_STORAGE_KEY)));
  }, []);

  // Global font size shortcuts: Ctrl/⌘ + '=' / '-' / '0' adjust body font size live in 1px steps.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      let delta: number | 'reset' | null = null;
      if (e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '+') delta = FONT_SIZE_STEP;
      else if (e.code === 'Minus' || e.code === 'NumpadSubtract') delta = -FONT_SIZE_STEP;
      else if (e.code === 'Digit0' || e.code === 'Numpad0') delta = 'reset';
      if (delta === null) return;
      e.preventDefault();
      const cur = parseFontSize(localStorage.getItem(FONT_SIZE_STORAGE_KEY));
      const next = delta === 'reset' ? FONT_SIZE_DEFAULT : clampFontSize(cur + delta);
      localStorage.setItem(FONT_SIZE_STORAGE_KEY, String(next));
      applyFontSize(next);
      window.dispatchEvent(new Event(FONT_SIZE_CHANGED_EVENT));
      setScaleToast({
        msg: next === FONT_SIZE_DEFAULT ? `字体大小已重置为 ${FONT_SIZE_DEFAULT}px` : `字体大小 ${next}px（Ctrl+0 重置）`,
        tone: 'info',
      });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Re-read the titlebar resource-monitor preference when Settings toggles it (live).
  useEffect(() => {
    const reread = () => setResMonEnabled(parseResMonitor(localStorage.getItem(RES_MONITOR_KEY)));
    window.addEventListener(RES_MONITOR_CHANGED_EVENT, reread);
    return () => window.removeEventListener(RES_MONITOR_CHANGED_EVENT, reread);
  }, []);

  // Poll CPU/memory usage for the titlebar monitor. CPU% is a delta between
  // samples, so the first tick reads ~0 and subsequent ticks are accurate.
  useEffect(() => {
    if (!isTauri || !resMonEnabled) { setResources(null); return; }
    let alive = true;
    const tick = () => {
      getSystemResources()
        .then(r => { if (alive) setResources(r); })
        .catch(() => { if (alive) setResources(null); });
    };
    tick();
    const timer = setInterval(tick, 3000);
    return () => { alive = false; clearInterval(timer); };
  }, [resMonEnabled]);

  // Re-read the quick-capture shortcut whenever Settings changes it (live, no reload).
  useEffect(() => {
    const reread = () => {
      setQuickShortcut(parseQuickCaptureShortcut(localStorage.getItem(QUICK_CAPTURE_SHORTCUT_KEY)));
      setVoiceShortcut(parseVoiceInputShortcut(localStorage.getItem(VOICE_INPUT_SHORTCUT_KEY)));
    };
    window.addEventListener(SHORTCUT_CHANGED_EVENT, reread);
    return () => window.removeEventListener(SHORTCUT_CHANGED_EVENT, reread);
  }, []);

  // Global hotkey → open 速录念头. Modifier-guarded combos won't collide with plain
  // typing, so it fires regardless of focus (the expected "quick capture" behavior).
  useEffect(() => {
    if (!quickShortcut.enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (!comboMatchesEvent(quickShortcut.combo, e)) return;
      e.preventDefault();
      setQuickAutoVoice(false);
      setShowQuick(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quickShortcut]);

  // Global hotkey → toggle voice input on whichever live-voice surface is active
  // (会议室 Composer / 速录念头…). If none is mounted, fall back to opening 速录念头
  // and auto-starting its recording, so the key always does *something* voice-related.
  useEffect(() => {
    if (!voiceShortcut.enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (!comboMatchesEvent(voiceShortcut.combo, e)) return;
      e.preventDefault();
      if (!triggerVoiceInput()) {
        setQuickAutoVoice(true);
        setShowQuick(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [voiceShortcut]);

  // Auth check intentionally removed: spawning the claude Electron subprocess
  // at any point while WebKitGTK is active delivers SIGTRAP to our process,
  // triggering a NeedDebuggerBreak trap that permanently freezes IPC.
  // Auth errors surface naturally when pipeline tasks fail to run.

  useEffect(() => {
    refreshBadges();
    const onCustom = () => refreshBadges();
    window.addEventListener('AutoForge:badges-refresh', onCustom);
    return () => window.removeEventListener('AutoForge:badges-refresh', onCustom);
  }, [refreshBadges]);

  // Load operator profile + activity-inbox unread count on startup.
  useEffect(() => {
    void loadOperator();
    refreshNotifUnread();
  }, [refreshNotifUnread]);

  // Track maximize state so the window shadow gutter collapses when maximized.
  useEffect(() => {
    if (!isTauri) return;
    win().isMaximized().then(setMaximized);
    let unlisten: (() => void) | undefined;
    win().onResized(() => win().isMaximized().then(setMaximized))
         .then(fn => { unlisten = fn; });
    return () => unlisten?.();
  }, []);

  // Single consolidated listener for all autoforge://event traffic.
  // Three separate listen() calls were previously registered here — each event
  // fired all three handlers simultaneously, causing 5+ concurrent IPC calls
  // (including a Rust check_auth() that spawns 2 subprocesses every time).
  useEffect(() => {
    if (!isTauri) return;

    const notify = (title: string, body: string) => {
      try {
        if (typeof Notification === 'undefined') return;
        if (Notification.permission === 'granted') {
          new Notification(title, { body });
        } else if (Notification.permission !== 'denied') {
          Notification.requestPermission().then(p => {
            if (p === 'granted') new Notification(title, { body });
          });
        }
      } catch { /* notifications unavailable — ignore */ }
    };

    // Debounce heavy refresh calls: collapse bursts within 500 ms into one call.
    let badgeTimer: ReturnType<typeof setTimeout> | null = null;
    let healthTimer: ReturnType<typeof setTimeout> | null = null;
    let notifTimer: ReturnType<typeof setTimeout> | null = null;
    const debouncedBadges = () => {
      if (badgeTimer) clearTimeout(badgeTimer);
      badgeTimer = setTimeout(() => { badgeTimer = null; refreshBadges(); }, 500);
    };
    const debouncedHealth = () => {
      if (healthTimer) clearTimeout(healthTimer);
      healthTimer = setTimeout(() => { healthTimer = null; refreshHealth(); }, 500);
    };
    // Notifications are persisted by a task spawned *after* event::emit, so the
    // row may not exist the instant the webview receives the event — wait 900 ms
    // before re-counting unread to avoid racing the backend insert.
    const debouncedNotif = () => {
      if (notifTimer) clearTimeout(notifTimer);
      notifTimer = setTimeout(() => { notifTimer = null; refreshNotifUnread(); }, 900);
    };

    let unlisten: (() => void) | undefined;
    listen<Record<string, unknown>>('autoforge://event', e => {
      const ev = e.payload as {
        type?: string; issue_title?: string; stage?: number;
        cr_id?: string; iteration?: number; status?: string; summary?: string;
      };

      // Debounced IPC refreshes.
      debouncedBadges();
      debouncedHealth();
      debouncedNotif();

      // Desktop notifications (only for actionable events).
      switch (ev?.type) {
        case 'review_needed':
          notify(`需要审核 · 节点 ${ev.stage ?? '?'}`, ev.issue_title ?? '有新的待审核项');
          break;
        case 'iteration_warning':
          notify('迭代次数告警', `${ev.cr_id ?? ''} 已迭代 ${ev.iteration ?? ''} 轮，建议人工介入`);
          break;
        case 'cr_merged':
          notify('已合并到 dev', ev.cr_id ?? '');
          break;
        case 'test_completed':
          notify(ev.status === 'passed' ? '测试通过' : '测试失败', ev.summary ?? '');
          break;
        default:
          break;
      }
    }).then(fn => { unlisten = fn; });

    // Delay the initial health check by 2 s so that the critical startup IPC
    // calls (list_conversations, mark_conversation_read, etc.) complete before
    // we spawn the `claude auth status` subprocess.  The subprocess exit triggers
    // a NeedDebuggerBreak trap in WebKitGTK that disrupts the GTK event loop;
    // delaying it past the sensitive startup window avoids the freeze.
    const startupHealthTimer = setTimeout(() => refreshHealth(), 2000);

    return () => {
      clearTimeout(startupHealthTimer);
      if (badgeTimer) clearTimeout(badgeTimer);
      if (healthTimer) clearTimeout(healthTimer);
      if (notifTimer) clearTimeout(notifTimer);
      unlisten?.();
    };
  }, [refreshBadges, refreshHealth, refreshNotifUnread]);

  const stageLabel = health
    ? health.stage === 'paused' ? '系统暂停'
      : health.stage === 'throttled' ? '单线程降速'
      : '流水线运行中'
    : '状态检测中';
  const navBadge = (id: Page) => id === 'chat' ? badges.chat : id === 'home' ? badges.audit : 0;

  return (
    <div className={'os-window' + (maximized ? ' maximized' : '')}>
      {/* Custom titlebar — onMouseDown triggers window drag */}
      <div className="os-titlebar" onMouseDown={handleTitlebarMouseDown}>
        <TrafficLights maximized={maximized} setMaximized={setMaximized} />
        <div className="tb-title">AUTO<b>FORGE</b> · 通用软件工厂</div>
        <div className="tb-right">
          {resMonEnabled && resources && (
            <span
              className="tb-res"
              title={`CPU ${resources.cpu_pct.toFixed(0)}% · 内存 ${resources.mem_used_mb} / ${resources.mem_total_mb} MB`}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 10,
                fontFamily: 'var(--font-mono)', fontSize: 'var(--text-caption)',
                color: 'var(--text-3)', letterSpacing: '.04em',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <span style={{ color: 'var(--text-faint)' }}>CPU</span>
                <span style={{ color: resBadgeColor(resources.cpu_pct) }}>{resources.cpu_pct.toFixed(0)}%</span>
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <span style={{ color: 'var(--text-faint)' }}>MEM</span>
                <span style={{ color: resBadgeColor(resources.mem_pct) }}>{resources.mem_pct.toFixed(0)}%</span>
              </span>
            </span>
          )}
          <span className={'chip ' + (health?.stage === 'paused' ? 'red' : health?.stage === 'throttled' ? 'amber' : 'green')} style={{ padding: '3px 9px' }}>
            <span className={'dot ' + (health?.stage === 'paused' ? 'red' : 'green')} style={{ width: 6, height: 6, boxShadow: 'none' }} />
            {stageLabel}
            {health && <span style={{ marginLeft: 6, fontFamily: 'var(--font-mono)' }}>{health.active_slots}/{health.total_slot_capacity}</span>}
          </span>
        </div>
      </div>

      <div className="os-body">
        <div className="rail">
          <div className="rail-inner">
          <div className="rail-logo" title="AutoForge">
            <span className="rail-ic"><ForgeLogo size={32} /></span>
            <span className="rail-label rail-wordmark">AUTO<b>FORGE</b></span>
          </div>
          {NAV.map(n => {
            const badge = navBadge(n.id);
            return (
            <button
              key={n.id}
              className={'rail-item' + (activeNav === n.id ? ' active' : '')}
              onClick={() => navigate(n.id)}
              title={n.name}
            >
              <span className="rail-ic">
                <Icon name={n.ic} size={23} />
                {badge > 0 && activeNav !== n.id && <span className="rail-badge">{badge}</span>}
              </span>
              <span className="rail-label">{n.name}</span>
            </button>
            );
          })}
          <button
            className="rail-item rail-zap"
            title={quickShortcut.enabled ? `速录念头（${formatCombo(quickShortcut.combo)}）` : '速录念头（随手记，入待整理池）'}
            onClick={() => setShowQuick(true)}
          >
            <span className="rail-ic"><Icon name="zap" size={23} /></span>
            <span className="rail-label">速录</span>
          </button>
          <div className="rail-spacer" />
          <button
            className="rail-item"
            title={theme.mode === 'dark' ? '切换浅色' : '切换深色'}
            onClick={() => setTheme(t => ({ ...t, mode: oppositeMode(t.mode) }))}
          >
            <span className="rail-ic"><Icon name={theme.mode === 'dark' ? 'sun' : 'moon'} size={23} /></span>
            <span className="rail-label">{theme.mode === 'dark' ? '浅色模式' : '深色模式'}</span>
          </button>
          <button
            className={'rail-item' + (page === 'settings' ? ' active' : '')}
            onClick={() => navigate('settings')}
            title="设置"
          >
            <span className="rail-ic"><Icon name="settings" size={23} /></span>
            <span className="rail-label">设置</span>
          </button>
          <button
            className={'rail-item rail-me' + (showOperator ? ' active' : '')}
            title="我的账户 · 活动中心"
            onClick={() => setShowOperator(v => !v)}
          >
            <span className="rail-ic">
              <MeAvatar size={34} />
              {notifUnread > 0 && !showOperator && <span className="rail-badge">{notifUnread}</span>}
            </span>
            <span className="rail-label">我的账户</span>
          </button>
          </div>
        </div>

        <div className="content lc-shell">
          {page==='audit'&&<div className="lc-line lc-back"><button className="btn btn-ghost btn-sm" onClick={()=>navigate(returnPage)}><Icon name="chevLeft" size={14}/>返回{activeNav==='issues'?'需求':activeNav==='projects'?'项目':'工作台'}</button></div>}
          {!['projects','settings','chat'].includes(context)&&<div className="content" style={{display:page==='audit'?'none':'flex'}}>
            <Workspace active={page!=='audit'} view={context as WorkspaceView} scope={scope} select={setScope} navigate={navigate} open={goToAudit} stage={goToAuditStage}
              directory={architecture=>showProject({projectId:architecture?scope:'',tab:architecture?'architecture':'info',query:''})}
              chat={()=>navigate('chat')}>
              <BlueprintPage target={blueprintTarget} initialId={scope} onSelect={setScope} onTargetConsumed={()=>setBlueprintTarget(null)}
                onOpenAudit={(projectId,issueId)=>goToAudit({projectId,issueId})}
                onOpenDelivery={id=>showProject({projectId:id,tab:'delivery',query:''})}/>
            </Workspace>
          </div>}
          {projectDiscussion&&page==='chat'&&<div className="lc-line lc-back"><button className="btn btn-sm btn-ghost" onClick={()=>navigate('projects')}><Icon name="chevLeft" size={14}/>返回项目</button></div>}
          {page==='chat'&&<div className="content" style={{flexDirection:'row'}}><ConversationsPage discussion={discussion} onConsumed={()=>setDiscussion(null)}/></div>}
          {(context==='projects'||projectDiscussion)&&<div className="content" style={{display:page==='projects'?'flex':'none'}}><ProjectsPage location={location} move={loc=>{move(loc);setScope(loc.projectId)}} onOpenBlueprint={goToBlueprint}
            discuss={d=>{navigate('chat');setProjectDiscussion(true);setDiscussion(d)}} audit={(projectId,issueId)=>goToAudit({projectId,issueId})}/></div>}
          {page==='audit'&&<AuditPage discuss={d=>{navigate('chat');setDiscussion(d)}} target={auditTarget} onTargetConsumed={()=>setAuditTarget(null)} openLedger={auditOpenLedger} onLedgerConsumed={()=>setAuditOpenLedger(false)} stageTarget={auditStage} onStageConsumed={()=>setAuditStage(null)}/>}
          {page==='settings'&&<SettingsPage theme={theme} onThemeChange={setTheme}/>}
        </div>

      </div>
      {showQuick && <QuickCapture initialId={scope} onTriage={id=>{setShowQuick(false);setQuickAutoVoice(false);setScope(id);navigate('triage')}} autoVoice={quickAutoVoice} onClose={() => { setShowQuick(false); setQuickAutoVoice(false); }} />}
      {showOperator && (
        <OperatorPanel
          onClose={() => setShowOperator(false)}
          onNavigate={navigateFromNotification}
          onUnreadChange={refreshNotifUnread}
        />
      )}
      <Toast data={scaleToast} onClose={() => setScaleToast(null)} />
    </div>
  );
}
