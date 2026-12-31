// Separate from exports, plan activity and the editable plan. No attachment bytes.
export const versionMigration={
  id:3,name:"initiative-versions",schema:[
    `CREATE TABLE initiative_version_records (
      project TEXT NOT NULL REFERENCES projects(slug),
      number INTEGER NOT NULL CHECK(number>=1),
      revision TEXT NOT NULL,
      label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 100),
      reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 600),
      actor TEXT NOT NULL,
      saved_at TEXT NOT NULL,
      snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
      PRIMARY KEY(project,number)
    )`,
    `CREATE TRIGGER initiative_version_records_insert BEFORE INSERT ON initiative_version_records
      WHEN NEW.number<>(SELECT coalesce(max(number),0)+1 FROM initiative_version_records WHERE project=NEW.project)
      BEGIN SELECT RAISE(ABORT,'Invalid version sequence'); END`,
    `CREATE TRIGGER initiative_version_records_update BEFORE UPDATE ON initiative_version_records
      BEGIN SELECT RAISE(ABORT,'Versions are immutable'); END`,
    `CREATE TRIGGER initiative_version_records_delete BEFORE DELETE ON initiative_version_records
      BEGIN SELECT RAISE(ABORT,'Versions are retained'); END`
  ]
};
