import {scope} from "./owner-scope.mjs";
// Owner-only classifications live in Portfolio. Never put them in plan documents or grants.
export async function businessUnits(db,email,{offset=0,limit=25,archived=false}){
  const table=archived?"workspace_unit_archive":"workspace_units";
  const [settings,page]=await db.batch([
    db.prepare("SELECT enabled FROM workspace_unit_settings WHERE owner=?").bind(email),
    db.prepare(`SELECT u.id,u.name,u.revision,
      (SELECT count(*) FROM workspace_unit_plans a WHERE a.owner=u.owner AND a.unit_id=u.id
        AND a.project IN (SELECT p.slug ${scope})) AS assignmentCount
      FROM ${table} u
      JOIN workspace_unit_settings s ON s.owner=u.owner AND s.enabled=1
      WHERE u.owner=? ORDER BY u.name_key,u.id LIMIT ? OFFSET ?`).bind(email,email,limit+1,offset)
  ]);
  return {enabled:!!settings.results[0]?.enabled,items:page.results.slice(0,limit),
    nextOffset:page.results.length>limit?offset+limit:null};
}

const invalid={error:"Check business_units_list and the current assignment in initiatives_read. No change saved."};
const noUnitChange={sql:"",values:[]};

// Portfolio can change the assignment independently of the document revision.
// Recheck the previewed settings, destination and assignment inside the plan write.
export async function prepareUnit(db,email,row,args){
  const {businessUnitId:id,businessUnitRevision:revision,businessUnitAssignmentRevision:assignment}=args;
  if(id===undefined)return revision===undefined&&assignment===undefined?noUnitChange:invalid;
  if(row&&assignment===undefined)return invalid;
  if(id===null&&(!assignment||revision!==undefined))return invalid;
  const scope=` FROM workspace_unit_settings s
    LEFT JOIN workspace_units u ON u.owner=s.owner AND u.id=?
    LEFT JOIN workspace_unit_plans a ON a.owner=s.owner AND a.project=?
    WHERE s.owner=? AND s.enabled=1 AND coalesce(a.revision,0)=?`;
  const values=[id,row?.slug??null,email,assignment??0];
  const target=await db.prepare("SELECT s.version,u.name,u.revision,a.unit_id"+scope).bind(...values).first();
  if(!target||id!==null&&!target.revision||revision!==undefined&&target.revision!==revision)return invalid;
  if(id===null&&!target.unit_id)return invalid;
  return {
    sql:" AND EXISTS (SELECT 1"+scope+" AND s.version=? AND u.revision IS ?)",
    values:[...values,target.version,target.revision],
    preview:{businessUnitId:id,businessUnitName:target.name},
    // Only the winner of the guarded project write has the new random revision.
    statement:(session,slug,saved)=>session.prepare(`INSERT INTO workspace_unit_plans(owner,project,unit_id)
      SELECT ?,slug,? FROM projects WHERE slug=? AND revision=?
      ON CONFLICT(owner,project) DO UPDATE SET unit_id=excluded.unit_id,revision=revision+1`)
      .bind(email,id,slug,saved)
  };
}
