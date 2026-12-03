-- RootCause-only staging. Never apply this to a production or Workspace 002 database.
CREATE TABLE IF NOT EXISTS upgrade_control(
  id INTEGER PRIMARY KEY, mode TEXT, paused INTEGER, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS runner_config(
  id INTEGER PRIMARY KEY, enabled INTEGER, last_seen TEXT, last_run_id TEXT, last_workflow_sha TEXT
);
CREATE TABLE IF NOT EXISTS code_jobs(
  id TEXT PRIMARY KEY, title TEXT, kind TEXT, profile TEXT, base_sha TEXT, edits TEXT,
  status TEXT DEFAULT 'queued', created_at TEXT, started_at TEXT, completed_at TEXT,
  run_id TEXT, run_attempt TEXT, lease_until INTEGER, summary TEXT DEFAULT '',
  branch TEXT, pr_url TEXT, commit_sha TEXT, checks TEXT DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS activity(id TEXT, kind TEXT, detail TEXT, created_at TEXT);

INSERT OR IGNORE INTO upgrade_control VALUES(1,'manual',0,CURRENT_TIMESTAMP);
INSERT OR IGNORE INTO runner_config VALUES(1,0,NULL,NULL,NULL);
