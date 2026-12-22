CREATE TABLE IF NOT EXISTS workspace_invites (
  project TEXT NOT NULL REFERENCES projects(slug),
  email TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('viewer','contributor')),
  state TEXT NOT NULL CHECK (state IN ('pending','accepted','revoked')),
  expires INTEGER NOT NULL,
  PRIMARY KEY(project, email)
);

CREATE INDEX IF NOT EXISTS workspace_members_by_email ON members(email,enabled);

CREATE TABLE IF NOT EXISTS workspace_activity (
  id INTEGER PRIMARY KEY,
  project TEXT NOT NULL REFERENCES projects(slug),
  actor TEXT NOT NULL,
  event TEXT NOT NULL,
  subject TEXT,
  recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
