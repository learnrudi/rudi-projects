CREATE TABLE portal_organizations (
  client TEXT PRIMARY KEY NOT NULL REFERENCES portal_directory(client),
  owner TEXT NOT NULL,
  enrolled_at TEXT NOT NULL
);

CREATE TABLE portal_memberships (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL REFERENCES portal_organizations(client),
  email TEXT NOT NULL CHECK(email=lower(email)),
  audience TEXT NOT NULL CHECK(audience IN ('owner','viewer','guest')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  approved_by TEXT,
  approved_at TEXT,
  CHECK((id=0)=(audience='owner')),
  UNIQUE(client,email),
  UNIQUE(id,email)
);

CREATE TABLE portal_member_grants (
  project TEXT NOT NULL REFERENCES projects(slug) ON DELETE CASCADE,
  viewer_id INTEGER NOT NULL,
  email TEXT NOT NULL,
  member TEXT NOT NULL,
  snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
  version TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  approved_at TEXT NOT NULL,
  PRIMARY KEY (project, viewer_id),
  UNIQUE (project, member),
  FOREIGN KEY(viewer_id,email) REFERENCES portal_memberships(id,email)
);

CREATE TRIGGER portal_member_scope BEFORE INSERT ON portal_member_grants
WHEN NOT EXISTS (SELECT 1 FROM portal_memberships m JOIN projects p ON p.client=m.client
  WHERE m.id=NEW.viewer_id AND m.email=NEW.email AND m.audience<>'owner' AND p.slug=NEW.project)
BEGIN
  SELECT RAISE(ABORT,'Invalid portal membership');
END;

CREATE TRIGGER portal_member_assignment BEFORE INSERT ON portal_assignments
WHEN NOT EXISTS(SELECT 1 FROM portal_assignments WHERE project=NEW.project AND member=NEW.member)
  AND EXISTS(SELECT 1 FROM portal_member_grants WHERE project=NEW.project AND member=NEW.member)
BEGIN
  SELECT RAISE(ABORT,'Review portal team');
END;

CREATE TRIGGER portal_member_start AFTER INSERT ON portal_organizations
BEGIN
  INSERT INTO portal_memberships(id,client,email,audience)
    VALUES(0,NEW.client,NEW.owner,'owner');
  INSERT INTO portal_memberships(id,client,email,audience,revision,approved_by,approved_at)
    SELECT v.id,NEW.client,v.email,CASE WHEN a.viewer_id IS NULL THEN 'viewer' ELSE 'guest' END,
      v.revision,a.approved_by,a.approved_at
    FROM viewer_access v JOIN projects p ON p.slug=v.project
    LEFT JOIN portal_approvals a ON a.viewer_id=v.id WHERE p.client=NEW.client;
  INSERT INTO portal_member_grants(project,viewer_id,email,member,snapshot,version,approved_by,approved_at)
    SELECT project,viewer_id,email,member,snapshot,version,approved_by,approved_at FROM portal_initiative_access;
  SELECT CASE WHEN EXISTS (SELECT * FROM portal_initiative_access EXCEPT SELECT * FROM portal_member_grants)
    OR EXISTS (SELECT * FROM portal_member_grants EXCEPT SELECT * FROM portal_initiative_access)
    THEN RAISE(ABORT,'Incomplete grant transfer') END;
  DELETE FROM portal_initiative_access;
END;

CREATE TRIGGER portal_primary_account BEFORE INSERT ON viewer_access
WHEN EXISTS(SELECT 1 FROM portal_organizations) AND NOT EXISTS(
  SELECT 1 FROM portal_memberships m JOIN projects p ON p.client=m.client
  WHERE m.id=NEW.id AND m.email=NEW.email AND m.audience<>'owner' AND m.enabled=1 AND p.slug=NEW.project)
BEGIN
  SELECT RAISE(ABORT,'Organization sign-in required');
END;

CREATE TRIGGER portal_member_retired BEFORE INSERT ON portal_initiative_access
WHEN EXISTS(SELECT 1 FROM portal_organizations)
BEGIN
  SELECT RAISE(ABORT,'Use organization grants');
END;
