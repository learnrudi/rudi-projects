import {addLinkedHuman} from "./add-human.mjs";

// Display links never grant sign-in or write tab choices. The source is selected by
// the host, not supplied by the browser. A fresh link ID invalidates older panels.
export async function changeSignin(db,actor,project,client,targets,input,policy){
  if(input.action==="add"&&policy)return addLinkedHuman(db,actor,project,client,targets,input,policy);
  const {action,email,id,member,linkId,projectRevision}=input;
  if(!["link","unlink"].includes(action)||!Number.isSafeInteger(id)||id<=0||
    typeof email!=="string"||typeof member!=="string"||!member||
    (action==="link"?linkId!==null:typeof linkId!=="string"||!linkId)||
    Object.keys(input).some(key=>!["action","id","email","member","linkId","projectRevision"].includes(key)))
    return {status:400};
  if(projectRevision!==project.revision)return {status:409};
  if(!JSON.parse(project.document).team.some(m=>m.name===member&&m.type==="human"))return {status:400};
  const scope=`FROM ${targets} m JOIN projects p ON m.project=p.slug
    JOIN members o ON o.project=p.slug AND o.email=? AND o.enabled=1 AND o.role='owner'
    WHERE p.client=? AND p.slug=? AND p.active=1 AND p.revision=? AND m.id=? AND m.email=?`;
  const keys=[actor.email,client,project.slug,project.revision,id,email];
  const result=action==="link"?
    await db.prepare(`INSERT INTO project_signin_links(project,email,member,link_id)
      SELECT m.project,m.email,?,? ${scope} ON CONFLICT DO NOTHING RETURNING link_id`)
      .bind(member,crypto.randomUUID(),...keys).first():
    await db.prepare(`DELETE FROM project_signin_links
      WHERE project=? AND email=? AND member=? AND link_id=? AND EXISTS (SELECT 1 ${scope}) RETURNING link_id`)
      .bind(project.slug,email,member,linkId,...keys).first();
  return result?{status:200,data:{changed:true}}:{status:409};
}
