-- Candidate for explicit installation by the Cloud host after project-work/schema.sql.
-- The application never creates or seeds tables on a browser request.
create table workspace_work.project_team_access (
  tenant_id uuid not null,
  workspace_id uuid not null,
  project_id uuid not null,
  owner_id uuid not null,
  revision integer not null check (revision > 0),
  audience jsonb not null check (jsonb_typeof(audience)='object'),
  grants jsonb not null check (jsonb_typeof(grants)='object'),
  primary key (tenant_id,workspace_id,project_id),
  foreign key (tenant_id,workspace_id,project_id)
    references workspace_work.projects(tenant_id,workspace_id,id)
);
create table workspace_work.project_team_history (
  tenant_id uuid not null, workspace_id uuid not null, project_id uuid not null,
  revision integer not null, project_revision integer not null,
  actor_id uuid not null, member_id uuid not null,
  action text not null check (action in ('project.member.change','project.member.revoke')),
  decision_id uuid not null, changed_at timestamptz not null default clock_timestamp(),
  previous_grant jsonb, next_grant jsonb,
  primary key (tenant_id,workspace_id,project_id,revision),
  foreign key (tenant_id,workspace_id,project_id)
    references workspace_work.project_team_access(tenant_id,workspace_id,project_id)
);
do $$ declare item text; begin
  foreach item in array array['project_team_access','project_team_history'] loop
    execute format('alter table workspace_work.%I enable row level security',item);
    execute format('alter table workspace_work.%I force row level security',item);
    execute format('create policy project_scope on workspace_work.%I to rudi_managed_ai_owner using (tenant_id=nullif(current_setting(''app.tenant_id'',true),'''')::uuid and workspace_id=nullif(current_setting(''app.workspace_id'',true),'''')::uuid) with check (tenant_id=nullif(current_setting(''app.tenant_id'',true),'''')::uuid and workspace_id=nullif(current_setting(''app.workspace_id'',true),'''')::uuid)',item);
    execute format('revoke all on workspace_work.%I from public,rudi_api,rudi_worker,rudi_readonly',item);
  end loop;
end $$;
