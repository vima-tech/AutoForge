-- 仅保存非密的交付资料，独立于仓库、提示词和部署脚本。
CREATE TABLE delivery_servers (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    environment TEXT NOT NULL,
    purpose TEXT NOT NULL,
    host TEXT NOT NULL,
    port INTEGER NOT NULL CHECK(port BETWEEN 1 AND 65535),
    owner TEXT NOT NULL
);
CREATE INDEX delivery_servers_project ON delivery_servers(project_id);
ALTER TABLE deployments ADD COLUMN version TEXT;
CREATE INDEX deployments_environment ON deployments(project_id, target_env, status, completed_at);
