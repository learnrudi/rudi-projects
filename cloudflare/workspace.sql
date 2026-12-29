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


-- Private workspace organization. Never change the deployment partition in projects.client.
CREATE TABLE IF NOT EXISTS workspace_clients (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  UNIQUE(owner,name_key),
  UNIQUE(owner,id)
);

-- A NULL client retains a revision so an old tab cannot undo a later move.
CREATE TABLE IF NOT EXISTS workspace_client_plans (
  owner TEXT NOT NULL,
  project TEXT NOT NULL REFERENCES projects(slug),
  client_id TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(owner,project),
  FOREIGN KEY(owner,client_id) REFERENCES workspace_clients(owner,id)
);

CREATE INDEX IF NOT EXISTS workspace_client_contents ON workspace_client_plans(owner,client_id);

-- Navigation membership only. Each portal independently checks Access and
-- project membership. There are no project files or login credentials here.
CREATE TABLE IF NOT EXISTS workspace_memberships (
  id TEXT PRIMARY KEY,
  issuer TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role='owner'),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  name TEXT NOT NULL,
  host TEXT NOT NULL,
  slug TEXT NOT NULL,
  project TEXT NOT NULL,
  portfolio INTEGER NOT NULL CHECK(portfolio IN (0,1)),
  UNIQUE(issuer,email,host),
  UNIQUE(issuer,email,name COLLATE NOCASE)
);

-- Optional owner-managed business units. A cleared assignment keeps its concurrency guard.
CREATE TABLE IF NOT EXISTS workspace_unit_settings (
  owner TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  version TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspace_units (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES workspace_unit_settings(owner),
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  UNIQUE(owner,id),
  UNIQUE(owner,name_key)
);

CREATE TABLE IF NOT EXISTS workspace_unit_plans (
  owner TEXT NOT NULL,
  project TEXT NOT NULL REFERENCES projects(slug),
  unit_id TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(owner,project),
  FOREIGN KEY(owner,unit_id) REFERENCES workspace_units(owner,id)
);

-- Retired labels have no assignments and cannot be selected by older writers.
CREATE TABLE IF NOT EXISTS workspace_unit_archive (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES workspace_unit_settings(owner),
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  revision INTEGER NOT NULL,
  archived_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS workspace_unit_receipts (
  owner TEXT NOT NULL REFERENCES workspace_unit_settings(owner),
  request_key TEXT NOT NULL,
  actor TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  receipt TEXT NOT NULL CHECK(json_valid(receipt)),
  recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(owner,request_key)
);

-- Directory labels belong to the owner, not to an Access identity or a grant.
-- The directory may be enrolled later, so validate live membership on each write.
CREATE TABLE IF NOT EXISTS workspace_team_titles (
  owner TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK(length(title)<=60),
  revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(owner,profile_id)
);

CREATE TABLE IF NOT EXISTS workspace_team_choices (
  owner TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('role','group')),
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
  name_key TEXT NOT NULL,
  PRIMARY KEY(owner,kind,name_key)
);

-- Each row is an immutable workflow or run revision and a retry receipt.
CREATE TABLE IF NOT EXISTS operation_records (
  project TEXT NOT NULL REFERENCES projects(slug),
  record TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('workflow','run')),
  version INTEGER NOT NULL CHECK(version>0),
  document TEXT NOT NULL CHECK(json_valid(document)),
  actor TEXT NOT NULL,
  request_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  action TEXT NOT NULL,
  recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(project,record,version),
  UNIQUE(project,request_key)
);

-- Provisioned independently in each writable organization. A portal
-- registration is never an organization creation grant.
CREATE TABLE IF NOT EXISTS workspace_owners (
  organization TEXT NOT NULL,
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  email TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  can_create INTEGER NOT NULL CHECK(can_create IN (0,1)),
  revision TEXT NOT NULL,
  PRIMARY KEY(organization,issuer,subject)
);

CREATE TABLE IF NOT EXISTS workspace_setups (
  organization TEXT NOT NULL,
  owner TEXT NOT NULL,
  actor TEXT NOT NULL,
  request_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  receipt TEXT NOT NULL CHECK(json_valid(receipt)),
  recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(organization,owner,request_key)
);

CREATE TABLE IF NOT EXISTS workspace_support (
  project TEXT NOT NULL REFERENCES projects(slug),
  operation TEXT NOT NULL REFERENCES projects(slug),
  PRIMARY KEY(project,operation)
);

-- Abort the entire D1 batch if a reviewed destination changed before commit.
CREATE VIEW IF NOT EXISTS workspace_preconditions AS SELECT 1 AS valid;

CREATE TRIGGER IF NOT EXISTS workspace_guard INSTEAD OF INSERT ON workspace_preconditions
BEGIN
  SELECT CASE WHEN NEW.valid IS NOT 1 THEN RAISE(ABORT,'Workforce preview changed') END;
END;

-- One sign-in per organization. The original and online partitions belong
-- to the same organization. Never derive sign-ins from Team or a client label.
CREATE TABLE IF NOT EXISTS organization_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  organization TEXT NOT NULL,
  email TEXT NOT NULL CHECK(email=lower(email)),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  UNIQUE(organization,email)
);

CREATE TRIGGER IF NOT EXISTS organization_join AFTER INSERT ON members
WHEN NEW.enabled=1 AND EXISTS(SELECT 1 FROM projects
  WHERE slug=NEW.project AND client IN ('rudi','rudi-online'))
BEGIN
  INSERT INTO organization_accounts(organization,email) VALUES('rudi',NEW.email)
    ON CONFLICT(organization,email) DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS organization_activate AFTER UPDATE OF enabled,email ON members
WHEN NEW.enabled=1 AND EXISTS(SELECT 1 FROM projects
  WHERE slug=NEW.project AND client IN ('rudi','rudi-online'))
BEGIN
  INSERT INTO organization_accounts(organization,email) VALUES('rudi',NEW.email)
    ON CONFLICT(organization,email) DO NOTHING;
END;

-- Enrollment never rewrites a grant and cannot reactivate a suspended account.
INSERT INTO organization_accounts(organization,email)
  SELECT DISTINCT 'rudi',m.email FROM members m JOIN projects p ON p.slug=m.project
    WHERE p.client IN ('rudi','rudi-online') AND m.enabled=1
      AND NOT EXISTS(SELECT 1 FROM organization_accounts a WHERE a.organization='rudi' AND a.email=m.email)
  ON CONFLICT(organization,email) DO NOTHING;
