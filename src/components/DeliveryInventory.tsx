import { useState } from 'react';
import Modal, { ConfirmDialog } from './Modal';
import Icon from './Icon';
import {
  saveDeliveryServer,
  removeDeliveryServer,
  type DeliveryServer,
  type ReleaseRecord,
  type Project,
} from '../services';

export const envName = (env: string) => (env === 'production' ? '生产' : env === 'staging' ? '预发' : env);
export function releaseSummary(records: ReleaseRecord[]) {
  return records
    .filter((r) => r.status === 'deployed')
    .map((r) => envName(r.target_env) + ' ' + (r.version || '版本未知'))
    .join(' · ');
}

export function ProjectDirectory({
  projects,
  servers,
  records,
  query,
  onQuery,
  open,
}: {
  projects: Project[];
  servers: DeliveryServer[];
  records: ReleaseRecord[];
  query: string;
  onQuery: (q: string) => void;
  open: (id: string, tab: 'info' | 'architecture' | 'delivery' | 'servers') => void;
}) {
  const q = query.trim().toLowerCase();
  const visible = projects
    .map((project) => {
      const hosts = servers.filter((s) => s.project_id === project.id);
      const releases = records.filter((r) => r.project_id === project.id);
      const summary = releaseSummary(releases);
      const match = hosts.find((s) =>
        [s.host, s.environment, s.purpose, s.owner].join(' ').toLowerCase().includes(q)
      );
      if (
        q &&
        !match &&
        ![project.name, project.slug, summary, ...releases.map((r) => r.version)]
          .join(' ')
          .toLowerCase()
          .includes(q)
      )
        return null;
      return (
        <div className="lc-directory" key={project.id}>
          <button className="lc-row" onClick={() => open(project.id, 'info')}>
            <Icon name="box" size={20} />
            <span>
              <strong>{project.name}</strong>
              <small>
                {project.status === 'active' ? '启用中' : '已停用'} · {summary || '暂无成功部署记录'}
              </small>
              {match && (
                <small>
                  {match.owner} · {match.environment} · {match.host}
                </small>
              )}
            </span>
          </button>
          <div className="lc-line">
            <button className="btn btn-sm" onClick={() => open(project.id, 'architecture')}>
              <Icon name="layers" size={14} />
              架构
            </button>
            <button className="btn btn-sm" onClick={() => open(project.id, 'delivery')}>
              交付档案
            </button>
            <button className="btn btn-sm" onClick={() => open(project.id, 'servers')}>
              服务器 {hosts.length}
            </button>
          </div>
        </div>
      );
    })
    .filter(Boolean);
  return (
    <div className="lc-scroll scroll">
      <div className="lc-page lc-stack">
        <label className="field">
          <input
            type="search"
            placeholder="查找项目、环境、团队、版本或主机名"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
          />
        </label>
        <section className="panel">
          <div className="panel-head">
            <strong>全部项目 · {visible.length}</strong>
            <small>选择项目进入总览</small>
          </div>
          {visible.length ? (
            visible
          ) : (
            <div className="lc-pad">{projects.length ? '没有匹配的项目' : '暂无项目，请先新建项目'}</div>
          )}
        </section>
      </div>
    </div>
  );
}

export function ServerInventory({
  project,
  servers,
  refresh,
}: {
  project: Project;
  servers: DeliveryServer[];
  refresh: () => void;
}) {
  const [draft, setDraft] = useState<DeliveryServer | null>(null);
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => {
    setDraft(null);
    setError('');
    setRemove(false);
  };
  async function save(deleting = false) {
    if (!draft || busy || draft.project_id !== project.id) return;
    setBusy(true);
    try {
      if (deleting) await removeDeliveryServer(project.id, draft.id);
      else await saveDeliveryServer(draft);
      refresh();
      close();
    } catch (e) {
      setError(String(e));
      setRemove(false);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <div className="panel-head">
        <strong>服务器档案 · {servers.length}</strong>
        <button
          className="btn btn-sm btn-primary"
          onClick={() =>
            setDraft({
              project_id: project.id,
              id: '',
              environment: '',
              host: '',
              purpose: '',
              port: 0,
              owner: '',
            })
          }
        >
          <Icon name="plus" size={14} />
          登记服务器
        </button>
      </div>
      {!servers.length && <div className="lc-pad">暂无服务器记录。登记档案不会连接主机或改变部署目标。</div>}
      {servers.map((s) => (
        <button key={s.id} className="lc-row" onClick={() => setDraft(s)}>
          <Icon name="cpu" />
          <span>
            <strong>{s.purpose}</strong>
            <small>
              {s.host} · 端口 {s.port} · {s.owner}
            </small>
          </span>
          <span className="chip">{s.environment}</span>
          <Icon name="edit" size={16} />
        </button>
      ))}
      {draft && (
        <Modal
          title={project.name + ' · ' + (draft.id ? '编辑服务器' : '登记服务器')}
          busy={busy}
          onClose={close}
          footer={
            <>
              {draft.id && (
                <button className="btn btn-danger" disabled={busy} onClick={() => setRemove(true)}>
                  移除记录
                </button>
              )}
              <button className="btn btn-accent" disabled={busy} onClick={() => save()}>
                保存档案
              </button>
            </>
          }
        >
          <div className="lc-stack">
            <small>只登记非密信息。不要填写口令、密钥、令牌或连接串。</small>
            {(
              [
                ['environment', '环境'],
                ['purpose', '服务用途'],
                ['host', '主机名或 IP 地址'],
                ['port', '端口'],
                ['owner', '维护团队'],
              ] as const
            ).map(([key, label]) => (
              <label className="field" key={key}>
                {label}
                <input
                  type={key === 'port' ? 'number' : 'text'}
                  autoComplete="off"
                  value={draft[key] || ''}
                  onChange={(e) =>
                    setDraft({ ...draft, [key]: key === 'port' ? Number(e.target.value) : e.target.value })
                  }
                />
              </label>
            ))}
            {error && <div role="alert">{error}</div>}
          </div>
        </Modal>
      )}
      {draft && remove && (
        <ConfirmDialog
          title="移除服务器档案"
          message={'仅移除 ' + draft.host + ' 的记录，不会停机或删除部署历史。'}
          busy={busy}
          onConfirm={() => save(true)}
          onCancel={() => setRemove(false)}
        />
      )}
    </section>
  );
}
