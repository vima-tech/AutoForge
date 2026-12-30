-- Quick blueprints keep their original lifecycle. A project owns one versioned
-- working set; reopening or renaming a file cannot reset the issue bindings.
CREATE TABLE incubation_boards (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    document TEXT NOT NULL
);
CREATE TABLE incubation_releases (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    package_id TEXT NOT NULL,
    issue_id TEXT NOT NULL UNIQUE,
    snapshot TEXT NOT NULL,
    analysis_job TEXT,
    review_cr TEXT,
    approved_head TEXT,
    PRIMARY KEY (project_id, package_id)
);
-- Keep the release as a tombstone even when an old issue has disappeared.
-- Invalidate late analysis callbacks and approvals on lifecycle changes.
CREATE TRIGGER incubation_analysis_reset AFTER UPDATE OF status ON issues
WHEN OLD.status='pending_analysis' AND NEW.status<>OLD.status
BEGIN
    UPDATE incubation_releases SET analysis_job=NULL WHERE issue_id=NEW.id;
END;
CREATE TRIGGER incubation_review_reset AFTER UPDATE OF status ON change_requests
WHEN NEW.status IN ('pending_execution','executing','pending_code_review','rejected','reverted')
BEGIN
    UPDATE incubation_releases SET approved_head=NULL WHERE review_cr=NEW.id;
END;
