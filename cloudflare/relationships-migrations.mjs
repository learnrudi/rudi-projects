import {versionedSteps} from "./schema-history.mjs";
export {bindingCheck} from "./schema-history.mjs";

function immutable(table,duplicate,update=""){
  return [
    `CREATE TRIGGER ${table}_no_replacement BEFORE INSERT ON ${table}
      WHEN ${duplicate}
      BEGIN SELECT RAISE(ABORT,'Relationship row already exists'); END`,
    `CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} ${update}
      BEGIN SELECT RAISE(ABORT,'Relationship row is immutable'); END`,
    `CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table}
      BEGIN SELECT RAISE(ABORT,'Relationship row is retained'); END`
  ];
}

const settings="relationship_settings";
const ledger="relationship_migrations";
const organization=`organization TEXT NOT NULL REFERENCES ${settings}(organization)`;
const version="version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0)";
const requestColumns=`${organization},
    project TEXT NOT NULL,
    actor TEXT NOT NULL,
    request_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    ${version}`;
const requestKey="PRIMARY KEY(organization,actor,request_id)";
const duplicateRequest=table=>`EXISTS (SELECT 1 FROM ${table}
  WHERE organization=NEW.organization AND actor=NEW.actor AND request_id=NEW.request_id)`;

const bindOrganization={
  id:1,
  name:"bind-organization",
  schema:[
    `CREATE TABLE relationship_settings (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1),
      organization TEXT NOT NULL UNIQUE CHECK(length(organization)>0),
      enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
      opportunities INTEGER NOT NULL DEFAULT 0 CHECK(opportunities IN (0,1) AND opportunities<=enabled)
    )`,
    ...immutable(settings,`EXISTS (SELECT 1 FROM ${settings})`,
      "WHEN NEW.singleton IS NOT OLD.singleton OR NEW.organization IS NOT OLD.organization"),
    `CREATE TABLE relationship_migrations (
      id INTEGER PRIMARY KEY CHECK(id>0),
      ${organization},
      checksum TEXT NOT NULL CHECK(length(checksum)=64 AND checksum NOT GLOB '*[^0-9a-f]*'),
      applied_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    ...immutable(ledger,`NEW.id<>coalesce((SELECT max(id) FROM ${ledger}),0)+1`),
    `CREATE TRIGGER relationship_settings_require_schema BEFORE UPDATE OF enabled ON relationship_settings
      WHEN NEW.enabled=1 AND NOT EXISTS (
        SELECT 1 FROM relationship_migrations WHERE id=2 AND organization=NEW.organization
      )
      BEGIN SELECT RAISE(ABORT,'Relationship migration incomplete'); END`
  ],
  bind:"INSERT INTO relationship_settings(singleton,organization) VALUES(1,?)"
};

const createRecords={
  id:2,
  name:"create-relationship-records",
  schema:[
    `CREATE TABLE relationship_records (
      ${organization},
      project TEXT NOT NULL REFERENCES projects(slug),
      id TEXT NOT NULL,
      ${version},
      value TEXT NOT NULL,
      PRIMARY KEY(organization,project,id)
    )`,
    `CREATE TABLE relationship_events (
      ${requestColumns},
      action TEXT NOT NULL,
      created_at INTEGER NOT NULL CHECK(typeof(created_at)='integer'),
      ${requestKey}
    )`,
    ...immutable("relationship_events",duplicateRequest("relationship_events")),
    `CREATE TABLE relationship_receipts (
      ${requestColumns},
      fingerprint TEXT NOT NULL,
      ${requestKey}
    )`,
    ...immutable("relationship_receipts",duplicateRequest("relationship_receipts"))
  ]
};

// Preserve the exact SQL and property order used for the original receipts.
export const relationshipMigrationPlan=Object.freeze([bindOrganization,createRecords]);
export const migrationSteps=()=>versionedSteps(relationshipMigrationPlan);
