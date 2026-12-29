CREATE TABLE portal_people (
  client TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  PRIMARY KEY(client,id)
);

CREATE TABLE portal_assignments (
  client TEXT NOT NULL,
  project TEXT NOT NULL REFERENCES projects(slug),
  member TEXT NOT NULL,
  person_id TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  role TEXT NOT NULL,
  team_group TEXT NOT NULL,
  PRIMARY KEY(project,member),
  UNIQUE(project,person_id),
  FOREIGN KEY(client,person_id) REFERENCES portal_people(client,id)
);

CREATE TABLE portal_directory (
  client TEXT PRIMARY KEY NOT NULL,
  seed TEXT
);

CREATE TRIGGER portal_person_insert AFTER INSERT ON portal_assignments
BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM projects WHERE slug=NEW.project AND client=NEW.client)
    THEN RAISE(ABORT,'Wrong directory') END;
  INSERT INTO portal_people(client,id,name) VALUES(NEW.client,NEW.person_id,NEW.member)
    ON CONFLICT(client,id) DO NOTHING;
END;

CREATE TRIGGER portal_directory_start AFTER INSERT ON portal_directory
BEGIN
  INSERT INTO portal_assignments(client,project,member,person_id,role,team_group)
    SELECT NEW.client,value->>0,value->>1,value->>2,value->>3,value->>4 FROM json_each(NEW.seed);
  UPDATE portal_directory SET seed=NULL WHERE client=NEW.client;
END;

CREATE TRIGGER portal_team_change AFTER UPDATE OF document,active ON projects
WHEN NEW.active=1 AND (OLD.active=0 OR OLD.document->'$.team' IS NOT NEW.document->'$.team')
  AND EXISTS(SELECT 1 FROM portal_directory WHERE client=NEW.client AND seed IS NULL)
BEGIN
  SELECT CASE WHEN OLD.active=1 AND EXISTS (
    SELECT 1 FROM json_each(NEW.document,'$.team') t
    WHERE t.value->>'$.type'='human' AND NOT EXISTS
      (SELECT 1 FROM portal_assignments a WHERE a.project=NEW.slug AND a.member=t.value->>'$.name')
      AND (EXISTS (SELECT 1 FROM portal_people d JOIN portal_assignments a ON a.client=d.client AND a.person_id=d.id
        WHERE d.client=NEW.client AND a.project<>NEW.slug AND
        lower(trim(t.value->>'$.name')) IN (lower(d.name),lower(a.member)))
      OR EXISTS (SELECT 1 FROM portal_initiative_access g WHERE g.project=NEW.slug AND g.member=t.value->>'$.name')))
    THEN RAISE(ABORT,'Review portal team') END;
  DELETE FROM portal_assignments WHERE project=NEW.slug AND NOT EXISTS
    (SELECT 1 FROM json_each(NEW.document,'$.team') t
      WHERE t.value->>'$.type'='human' AND t.value->>'$.name'=portal_assignments.member);
  INSERT INTO portal_assignments(client,project,member,role,team_group)
    SELECT NEW.client,NEW.slug,value->>'$.name',coalesce(value->>'$.role',''),coalesce(value->>'$.teamGroup','')
      FROM json_each(NEW.document,'$.team') WHERE value->>'$.type'='human'
    ON CONFLICT(project,member) DO UPDATE SET role=excluded.role,team_group=excluded.team_group;
END;

CREATE TRIGGER portal_team_new AFTER INSERT ON projects
WHEN NEW.active=1 AND EXISTS(SELECT 1 FROM portal_directory WHERE client=NEW.client AND seed IS NULL)
BEGIN
  INSERT INTO portal_assignments(client,project,member,role,team_group)
    SELECT NEW.client,NEW.slug,value->>'$.name',coalesce(value->>'$.role',''),coalesce(value->>'$.teamGroup','')
      FROM json_each(NEW.document,'$.team') WHERE value->>'$.type'='human';
END;
