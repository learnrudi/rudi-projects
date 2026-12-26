CREATE TABLE IF NOT EXISTS projects (
  slug TEXT PRIMARY KEY,
  client TEXT NOT NULL,
  revision TEXT NOT NULL,
  document TEXT NOT NULL CHECK (json_valid(document)),
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0,1)),
  edited_by TEXT,
  edited_at TEXT
);

-- Optional, operator-verified identity of an imported source. A matching
-- slug alone never links a local workspace to a hosted project.
CREATE TABLE IF NOT EXISTS portfolio_sources (
  slug TEXT PRIMARY KEY REFERENCES projects(slug) ON DELETE CASCADE,
  workspace TEXT NOT NULL,
  source_id TEXT NOT NULL,
  UNIQUE(workspace,source_id)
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

CREATE TABLE IF NOT EXISTS project_signin_links (
  project TEXT NOT NULL REFERENCES projects(slug),
  email TEXT NOT NULL,
  member TEXT NOT NULL CHECK (length(member)>0),
  link_id TEXT NOT NULL,
  PRIMARY KEY (project,email),
  UNIQUE (project,member)
);

CREATE TRIGGER IF NOT EXISTS forget_removed_profile AFTER UPDATE OF document ON projects
WHEN json_extract(OLD.document,'$.team') IS NOT json_extract(NEW.document,'$.team')
BEGIN
  DELETE FROM project_signin_links WHERE project=NEW.slug AND NOT EXISTS
    (SELECT 1 FROM json_each(NEW.document,'$.team') t
      WHERE t.value->>'$.type'='human' AND t.value->>'$.name'=project_signin_links.member);
END;

-- Freeze the visible layout on first upgrade, including pre-existing custom lists.
-- CREATE TABLE AS runs once. Reapplying the schema must never adopt newer tabs.
CREATE TABLE IF NOT EXISTS original_tab_layouts AS
  SELECT p.slug AS project,
    (SELECT json_group_array(json_object('id',value->>'$.id','visible',value->>'$.visible',
      'name',CASE WHEN lower(value->>'$.name')='library' THEN 'library' END))
      FROM json_each(p.document,'$.tabs')) AS layout
    FROM projects p WHERE json_type(p.document,'$.tabs')='array';

CREATE UNIQUE INDEX IF NOT EXISTS original_layout_by_project ON original_tab_layouts(project);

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
