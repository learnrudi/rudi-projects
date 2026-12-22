CREATE TABLE IF NOT EXISTS viewer_access (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project TEXT NOT NULL REFERENCES projects(slug),
  email TEXT NOT NULL CHECK (email = lower(email)),
  member TEXT,
  tabs TEXT CHECK (tabs IS NULL OR json_valid(tabs)),
  revision INTEGER NOT NULL DEFAULT 1,
  changed_by TEXT,
  changed_at TEXT,
  UNIQUE (project, email),
  CHECK ((member IS NULL) = (tabs IS NULL))
);
