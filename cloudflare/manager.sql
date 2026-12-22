-- Apply after schema.sql and activity.sql. Keep existing slugs and JSON documents.
-- A number is local to one D1 database. The UUID travels with a reference across databases.
CREATE TABLE IF NOT EXISTS plan_ids (
  plan_id INTEGER PRIMARY KEY AUTOINCREMENT,
  project TEXT NOT NULL UNIQUE REFERENCES projects(slug),
  plan_uuid TEXT NOT NULL UNIQUE DEFAULT (
    lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
    substr(hex(randomblob(2)),2) || '-' || substr('89ab',1+(random() & 3),1) ||
    substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))
  )
);

CREATE TRIGGER IF NOT EXISTS assign_plan_id AFTER INSERT ON projects
BEGIN
  INSERT INTO plan_ids(project) VALUES (NEW.slug);
END;

INSERT INTO plan_ids(project)
  SELECT slug FROM projects p
  WHERE NOT EXISTS (SELECT 1 FROM plan_ids i WHERE i.project=p.slug)
  ORDER BY slug;

CREATE TRIGGER IF NOT EXISTS keep_plan_id BEFORE UPDATE ON plan_ids
BEGIN
  SELECT RAISE(ABORT,'Plan identity is immutable');
END;

CREATE TRIGGER IF NOT EXISTS retain_plan_id BEFORE DELETE ON plan_ids
BEGIN
  SELECT RAISE(ABORT,'Plan identity is immutable');
END;

-- A source is an operator-assigned key for one approved feed, never a URL or credential.
-- No row means no permission. Status changes require a separate opt-in.
CREATE TABLE IF NOT EXISTS plan_sources (
  plan_id INTEGER NOT NULL REFERENCES plan_ids(plan_id),
  source TEXT NOT NULL CHECK (length(source) BETWEEN 1 AND 100 AND source NOT GLOB '*[^a-zA-Z0-9_.:-]*'),
  allow_status INTEGER NOT NULL DEFAULT 0 CHECK (allow_status IN (0,1)),
  PRIMARY KEY (plan_id, source)
);
