-- RUDI Owner only. Each primary key is local to the verified owner in
-- the dedicated organization database. No resource stores a login or token.
CREATE TABLE IF NOT EXISTS workforce_capabilities (
  owner TEXT NOT NULL,
  profile_id TEXT NOT NULL REFERENCES workforce_profiles(id),
  skills TEXT NOT NULL CHECK(json_valid(skills)),
  connectors TEXT NOT NULL CHECK(json_valid(connectors)),
  revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(owner,profile_id)
);

CREATE TABLE IF NOT EXISTS workforce_sources (
  owner TEXT NOT NULL,
  source_id TEXT NOT NULL,
  connector TEXT NOT NULL,
  resource TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(owner,source_id),
  UNIQUE(owner,connector,resource)
);

-- An empty member is the initiative ceiling. Member grants stay with the
-- local placement, never with a reusable agent or a business unit.
CREATE TABLE IF NOT EXISTS workforce_policies (
  owner TEXT NOT NULL,
  project TEXT NOT NULL REFERENCES projects(slug),
  source_id TEXT NOT NULL,
  member TEXT NOT NULL,
  actions TEXT NOT NULL CHECK(json_valid(actions)),
  expires TEXT,
  task_id TEXT,
  run_id TEXT,
  source_revision INTEGER NOT NULL,
  ceiling_revision INTEGER,
  revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(owner,project,source_id,member),
  FOREIGN KEY(owner,source_id) REFERENCES workforce_sources(owner,source_id)
);

CREATE TABLE IF NOT EXISTS workforce_programs (
  owner TEXT NOT NULL,
  program_id TEXT NOT NULL,
  name TEXT NOT NULL,
  initiatives TEXT NOT NULL CHECK(json_valid(initiatives)),
  revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(owner,program_id)
);

-- Removal or reassignment must not leave a grant for a later namesake.
CREATE TRIGGER IF NOT EXISTS workforce_leave AFTER DELETE ON workforce_members
BEGIN
  DELETE FROM workforce_policies WHERE owner=OLD.owner AND project=OLD.project AND member=OLD.member;
END;

CREATE TRIGGER IF NOT EXISTS workforce_owner_disabled AFTER UPDATE OF enabled,role ON members
WHEN NEW.enabled=0 OR NEW.role<>'owner'
BEGIN
  DELETE FROM workforce_policies WHERE project=OLD.project AND owner=OLD.email;
END;

CREATE TRIGGER IF NOT EXISTS workforce_owner_removed AFTER DELETE ON members
BEGIN
  DELETE FROM workforce_policies WHERE project=OLD.project AND owner=OLD.email;
END;

CREATE TRIGGER IF NOT EXISTS workforce_archive AFTER INSERT ON plan_activity
WHEN NEW.details->>'$.lifecycle'='Archived'
BEGIN
  DELETE FROM workforce_policies WHERE project=NEW.project;
END;

CREATE TRIGGER IF NOT EXISTS workforce_revalidate AFTER UPDATE OF document,active ON projects
WHEN NEW.active=0 OR OLD.document->'$.team' IS NOT NEW.document->'$.team' OR OLD.document->'$.tasks' IS NOT NEW.document->'$.tasks'
BEGIN
  DELETE FROM workforce_policies WHERE project=OLD.slug AND (NEW.active=0 OR
    (member<>'' AND NOT EXISTS (
      SELECT 1 FROM json_each(OLD.document,'$.team') prior JOIN json_each(NEW.document,'$.team') current
      ON prior.value=current.value WHERE current.value->>'$.name'=workforce_policies.member
    )) OR (task_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM json_each(NEW.document,'$.tasks') n JOIN json_each(OLD.document,'$.tasks') o
      ON n.value->>'$.id'=o.value->>'$.id' WHERE n.value->>'$.id'=workforce_policies.task_id
      AND n.value->>'$.assignee'=o.value->>'$.assignee' AND n.value->>'$.status' NOT IN ('Done','Blocked')
    )));
END;

-- Retain automatic withdrawals in the same owner ledger as explicit changes.
CREATE TRIGGER IF NOT EXISTS workforce_withdrawn AFTER DELETE ON workforce_policies
BEGIN
  INSERT INTO workspace_setups(organization,owner,actor,request_key,fingerprint,receipt)
    SELECT 'rudi',OLD.owner,'policy','manage:withdrawn:'||lower(hex(randomblob(16))),'withdrawn',
      json_object('change',json_object('kind','withdrawn','id',i.plan_uuid,'sourceId',OLD.source_id,
        'member',OLD.member,'revision',OLD.revision,'profileId',(SELECT profile_id FROM workforce_members
          WHERE owner=OLD.owner AND project=OLD.project AND member=OLD.member)))
    FROM plan_ids i WHERE i.project=OLD.project;
END;
