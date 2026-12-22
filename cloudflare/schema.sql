CREATE TABLE IF NOT EXISTS projects (
  slug TEXT PRIMARY KEY,
  client TEXT NOT NULL,
  revision TEXT NOT NULL,
  document TEXT NOT NULL CHECK (json_valid(document)),
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0,1)),
  edited_by TEXT,
  edited_at TEXT
);

CREATE TABLE IF NOT EXISTS members (
  project TEXT NOT NULL REFERENCES projects(slug),
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','viewer','contributor')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  PRIMARY KEY (project, email)
);

CREATE TABLE IF NOT EXISTS project_tab_access (
  project TEXT NOT NULL,
  email TEXT NOT NULL,
  member TEXT,
  tabs TEXT NOT NULL CHECK (json_valid(tabs) AND json_type(tabs)='array'),
  revision INTEGER NOT NULL CHECK (revision>0),
  changed_by TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  PRIMARY KEY (project,email),
  FOREIGN KEY (project) REFERENCES projects(slug)
);

CREATE TABLE IF NOT EXISTS edits (
  project TEXT NOT NULL REFERENCES projects(slug),
  revision TEXT NOT NULL,
  actor TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  PRIMARY KEY (project, revision)
);

CREATE TRIGGER IF NOT EXISTS record_edit AFTER UPDATE OF revision ON projects
BEGIN
  INSERT INTO edits(project, revision, actor, saved_at)
  VALUES (NEW.slug, NEW.revision, NEW.edited_by, NEW.edited_at);
END;
