CREATE TABLE IF NOT EXISTS chat_work_links (
  ref TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_work_by_thread ON chat_work_links(thread_id, created_at DESC);
