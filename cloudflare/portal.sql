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

-- Only viewers approved through the owner form can use the guest sign-in.
-- No existing viewer is enrolled by creating this table.
CREATE TABLE IF NOT EXISTS portal_approvals (
  viewer_id INTEGER PRIMARY KEY REFERENCES viewer_access(id) ON DELETE CASCADE,
  approved_by TEXT NOT NULL,
  approved_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS portal_initiative_access (
  project TEXT NOT NULL REFERENCES projects(slug) ON DELETE CASCADE,
  viewer_id INTEGER NOT NULL REFERENCES viewer_access(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  member TEXT NOT NULL,
  snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
  version TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  approved_at TEXT NOT NULL,
  PRIMARY KEY (project, viewer_id),
  UNIQUE (project, member)
);
