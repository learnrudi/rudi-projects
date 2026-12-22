CREATE TABLE IF NOT EXISTS plan_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project TEXT NOT NULL REFERENCES projects(slug),
  event_key TEXT NOT NULL,
  revision TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  details TEXT NOT NULL CHECK (json_valid(details)),
  UNIQUE (project,event_key)
);

CREATE INDEX IF NOT EXISTS plan_activity_page ON plan_activity(project,id);

CREATE TRIGGER IF NOT EXISTS keep_activity_updates BEFORE UPDATE ON plan_activity
BEGIN
  SELECT RAISE(ABORT,'Activity is append-only');
END;

CREATE TRIGGER IF NOT EXISTS keep_activity_deletes BEFORE DELETE ON plan_activity
BEGIN
  SELECT RAISE(ABORT,'Activity is append-only');
END;

CREATE TABLE IF NOT EXISTS plan_sync (
  project TEXT PRIMARY KEY REFERENCES projects(slug),
  checked_at TEXT NOT NULL
);
