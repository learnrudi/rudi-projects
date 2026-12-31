-- Empty by default. Enrollment is an operator decision, never a client argument.
CREATE TABLE IF NOT EXISTS agent_pilots (
  owner TEXT NOT NULL,
  project TEXT NOT NULL UNIQUE REFERENCES projects(slug),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  PRIMARY KEY(owner,project)
);

CREATE TABLE IF NOT EXISTS agent_devices (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  project TEXT NOT NULL,
  digest TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK(role IN ('sender','reviewer')),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  FOREIGN KEY(owner,project) REFERENCES agent_pilots(owner,project)
);

-- A private intake receipt remains scoped to its original owner. Only a
-- verified filing can introduce this event into the project history.
CREATE TABLE IF NOT EXISTS agent_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  event_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  actor TEXT NOT NULL,
  device TEXT,
  fingerprint TEXT NOT NULL,
  body TEXT NOT NULL CHECK(json_valid(body)),
  project TEXT REFERENCES projects(slug),
  state TEXT NOT NULL CHECK(state IN ('filed','unfiled','suggestion','gap','accepted','dismissed','coverage')),
  received TEXT NOT NULL,
  resolved TEXT,
  UNIQUE(owner,event_id),
  CHECK(state!='filed' OR project IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS agent_review ON agent_events(owner,state,seq);

CREATE INDEX IF NOT EXISTS agent_history ON agent_events(owner,project,outcome,seq);

CREATE TRIGGER IF NOT EXISTS agent_filed AFTER INSERT ON agent_events
WHEN NEW.state='filed' BEGIN
  INSERT INTO plan_activity(project,event_key,revision,saved_at,details)
    SELECT NEW.project,'agent:'||NEW.event_id,p.revision,NEW.received,
      json_object('kind','agent','event',json(NEW.body)) FROM projects p WHERE p.slug=NEW.project;
END;

CREATE TRIGGER IF NOT EXISTS agent_assigned AFTER UPDATE OF state ON agent_events
WHEN OLD.state='unfiled' AND NEW.state='filed' BEGIN
  INSERT INTO plan_activity(project,event_key,revision,saved_at,details)
    SELECT NEW.project,'agent:'||NEW.event_id,p.revision,NEW.resolved,
      json_object('kind','agent','event',json(NEW.body)) FROM projects p WHERE p.slug=NEW.project;
END;

CREATE UNIQUE INDEX IF NOT EXISTS agent_task_origin ON plan_activity(project,json_extract(details,'$.createdFor'))
  WHERE json_extract(details,'$.createdFor') IS NOT NULL;
