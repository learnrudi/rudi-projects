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

-- One verified delivery hostname for this workspace, never a public R2 domain.
CREATE TABLE IF NOT EXISTS library_delivery (
  singleton INTEGER PRIMARY KEY CHECK (singleton=1),
  domain_id TEXT NOT NULL CHECK (length(domain_id)>0)
);

CREATE TABLE IF NOT EXISTS library_shares (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  project TEXT NOT NULL REFERENCES projects(slug),
  owner TEXT NOT NULL,
  folder TEXT,
  files TEXT NOT NULL CHECK (json_valid(files) AND json_array_length(files)>0),
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  revoked INTEGER
);

CREATE INDEX IF NOT EXISTS library_by_project ON library_shares(project,revoked,expires);

-- Preserve the exact reviewed set. Additions never expand a link. Moving,
-- removing, renaming or replacing a shared file ends the link, even after undo.
CREATE TRIGGER IF NOT EXISTS retire_library_shares AFTER UPDATE OF document,active,client ON projects
WHEN OLD.client='rudi-online' AND (NEW.active=0 OR NEW.client!=OLD.client OR
  json_extract(NEW.document,'$.library') IS NOT json_extract(OLD.document,'$.library'))
BEGIN
  UPDATE library_shares SET revoked=unixepoch()*1000
    WHERE project=OLD.slug AND revoked IS NULL AND expires>unixepoch()*1000
    AND (NEW.active=0 OR NEW.client!=OLD.client OR EXISTS (
      SELECT value->>'$.id',value->>'$.digest',value->>'$.title',value->>'$.filename',value->>'$.folder',value->>'$.section'
        FROM json_each(library_shares.files)
      EXCEPT
      SELECT value->>'$.id',value->>'$.digest',value->>'$.title',value->>'$.filename',value->>'$.folder',value->>'$.section'
        FROM json_each(NEW.document,'$.library.items')
    ));
END;
