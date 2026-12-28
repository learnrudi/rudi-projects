CREATE TABLE IF NOT EXISTS workforce_profiles (
  id TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('human','agent')),
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
  personal INTEGER NOT NULL DEFAULT 0 CHECK(personal=0 OR (personal=1 AND kind='human')),
  UNIQUE(owner,kind,id)
);

CREATE TABLE IF NOT EXISTS workforce_members (
  project TEXT NOT NULL REFERENCES projects(slug),
  member TEXT NOT NULL,
  owner TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('human','agent')),
  profile_id TEXT NOT NULL DEFAULT (
    lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
    substr(hex(randomblob(2)),2) || '-' || substr('89ab',1+(random() & 3),1) ||
    substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))
  ),
  FOREIGN KEY(owner,kind,profile_id) REFERENCES workforce_profiles(owner,kind,id),
  PRIMARY KEY(project,member),
  UNIQUE(project,profile_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS workforce_personal ON workforce_profiles(owner) WHERE personal=1;

CREATE TRIGGER IF NOT EXISTS workforce_profile_insert AFTER INSERT ON workforce_members
BEGIN
  INSERT INTO workforce_profiles(id,owner,kind,name)
    VALUES(NEW.profile_id,NEW.owner,NEW.kind,NEW.member) ON CONFLICT(id) DO NOTHING;
END;

CREATE VIEW IF NOT EXISTS workforce_roster AS
  SELECT p.slug AS project,m.email AS owner,t.value->>'$.name' AS member,t.value->>'$.type' AS kind
  FROM projects p JOIN members m ON m.project=p.slug JOIN json_each(p.document,'$.team') t
  WHERE p.client IN ('rudi','rudi-online') AND p.active=1 AND m.enabled=1 AND m.role='owner'
    AND t.value->>'$.type' IN ('agent','human');

CREATE TRIGGER IF NOT EXISTS workforce_join AFTER INSERT ON members
WHEN NEW.role='owner' AND NEW.enabled=1
BEGIN
  INSERT INTO workforce_members(project,member,owner,kind)
    SELECT project,member,owner,kind FROM workforce_roster
    WHERE project=NEW.project AND owner=NEW.email
    ON CONFLICT(project,member) DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS workforce_change AFTER UPDATE OF document ON projects
WHEN NEW.client IN ('rudi','rudi-online') AND OLD.document->'$.team' IS NOT NEW.document->'$.team'
BEGIN
  DELETE FROM workforce_members WHERE project=NEW.slug AND NOT EXISTS
    (SELECT 1 FROM json_each(NEW.document,'$.team') t
      WHERE t.value->>'$.type'=workforce_members.kind AND t.value->>'$.name'=workforce_members.member);
  INSERT INTO workforce_members(project,member,owner,kind)
    SELECT project,member,owner,kind FROM workforce_roster WHERE project=NEW.slug
    ON CONFLICT(project,member) DO NOTHING;
END;

CREATE VIEW IF NOT EXISTS workforce_import AS
  SELECT p.owner,p.kind,p.name,p.id,p.personal,m.project,m.member
  FROM workforce_profiles p JOIN workforce_members m ON m.profile_id=p.id;

CREATE TRIGGER IF NOT EXISTS workforce_load INSTEAD OF INSERT ON workforce_import
BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM workforce_roster r WHERE
    r.project=NEW.project AND r.owner=NEW.owner AND r.member=NEW.member AND r.kind=NEW.kind)
    THEN RAISE(ABORT,'Directory roster changed') END;
  INSERT INTO workforce_profiles(id,owner,name,kind,personal)
    VALUES(NEW.id,NEW.owner,NEW.name,NEW.kind,NEW.personal) ON CONFLICT(id) DO NOTHING;
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM workforce_profiles WHERE
    id=NEW.id AND owner=NEW.owner AND kind=NEW.kind AND name=NEW.name AND personal=NEW.personal)
    THEN RAISE(ABORT,'Directory identity conflict') END;
  INSERT INTO workforce_members(project,member,owner,kind,profile_id)
    VALUES(NEW.project,NEW.member,NEW.owner,NEW.kind,NEW.id);
  INSERT INTO project_signin_links(project,email,member,link_id)
    SELECT NEW.project,NEW.owner,NEW.member,lower(hex(randomblob(16)))
    WHERE NEW.personal=1 AND NOT EXISTS(SELECT 1 FROM project_signin_links
      WHERE project=NEW.project AND email=NEW.owner AND member=NEW.member);
END;

CREATE TRIGGER IF NOT EXISTS workforce_temporary AFTER UPDATE OF profile_id ON workforce_members
WHEN OLD.profile_id<>NEW.profile_id
BEGIN
  DELETE FROM workforce_profiles WHERE id=OLD.profile_id AND personal=0
    AND NOT EXISTS(SELECT 1 FROM workforce_members WHERE profile_id=OLD.profile_id);
END;
