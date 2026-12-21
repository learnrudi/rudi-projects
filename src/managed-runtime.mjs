import {isId,parseRequest,mutation} from "./managed-request.mjs";
import {teamStore,cloudTeamResolver} from "./team-store.mjs";
import {taskAccess} from "./managed-access.mjs";

export function validateBinding(binding){
  const {workspaceId,projectId,loadCollaboration,recordDecision}=binding;
  if(!isId(workspaceId)||!isId(projectId)||
    (binding.teamPermissions!==true&&typeof loadCollaboration!=="function")||typeof recordDecision!=="function")
    throw Error("A scoped Cloud host and policy binding are required.");
  if(binding.teamPermissions===true&&loadCollaboration!==undefined)
    throw Error("Choose one project policy source.");
}

export function createEditor(api,options,binding,html){
  validateBinding(binding);
  const {workspaceId,projectId,loadCollaboration}=binding;
  const service=new api.ApprovalUiService(options.authority,options.profiles);
  const profile=service.profile(workspaceId);
  if(binding.teamPermissions===true&&(!isId(binding.tenantId)||profile.tenantId!==binding.tenantId))
    throw Error("A matching tenant binding is required.");
  const path="/workspaces/"+workspaceId+"/projects/"+projectId+"/task-editor";
  const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
    "Content-Security-Policy":"frame-ancestors 'none'","Referrer-Policy":"no-referrer"};
  const denied=status=>Response.json({error:"Task request unavailable."},{status,headers});

  async function execute(token,identity,q){
    const teamWrite=["team.save","team.revoke"].includes(q.action);
    const write=teamWrite||q.action.startsWith("task.");
    const act=async(db,profile,save,prior)=>{
      await api.scopeWork(db,workspaceId);
      const scope={tenantId:profile.tenantId,workspaceId,actorId:identity.principalId,loadCollaboration};
      const project=await api.readProject(db,scope,projectId,save);
      // Restricted agent records require Cloud's separate audience projection.
      api.rejectLegacyRestricted(project);
      const policy=binding.teamPermissions===true?await teamStore(api,db,scope,project,binding,save&&teamWrite):null;
      if(policy)scope.loadCollaboration=policy.load;
      if(q.action.startsWith("team.")){
        if(!policy)throw new api.UiError(403,"Access unavailable.");
        if(teamWrite&&!save){
          if(!policy.list||prior?.policyRevision!==policy.revision)throw new api.UiError(409,"Reload permissions.");
          return {saved:true,policyRevision:policy.revision};
        }
        return policy.handle(q);
      }
      const access=await taskAccess(api,db,scope,project,{...binding,loadCollaboration:scope.loadCollaboration},policy);
      if(save){
        const task=await access.authorize(q);
        // Never send the stored document or receipt back to the browser. The
        // backend rechecks permissions, writes and audits in this transaction.
        await api.changeProject(db,scope,projectId,{...mutation(q,task),via:q.via,policyRevision:q.policyRevision},[]);
        return {saved:true};
      }
      if(q.action==="workspace")return access.workspace();
      if(!write)return access.details(q);
      return {saved:true,workspace:await access.workspace()};
    };
    // The final callback runs after COMMIT under a fresh session and policy.
    // It must never repeat the effect, even when releasing the result fails.
    return service.read(token,identity,workspaceId,(db,p)=>act(db,p,write),(db,p,value)=>act(db,p,false,value),null);
  }
  async function handle(request){
    try{
      const url=new URL(request.url);
      if(url.origin!==options.publicOrigin||url.pathname!==path||url.search)return denied(404);
      if(!["GET","POST"].includes(request.method))return denied(405);
      const token=api.browserToken(request);
      const identity=await options.identity.authenticate(token);
      if(request.method==="GET"){
        const display=()=>new Response(html,{headers:{...headers,"Content-Type":"text/html; charset=utf-8"}});
        if(!binding.internalOnly)return display();
        const allowed=await execute(token,identity,{action:"team.version"});
        return api.finalizeAuthority(allowed,display);
      }
      const input=await api.workJson(request,options.publicOrigin);
      let q;
      try{q=parseRequest(input)}catch{return denied(422)}
      const result=await execute(token,identity,q);
      return api.finalizeAuthority(result,()=>Response.json(result,{headers}));
    }catch(error){
      return denied(api.failure(error).status);
    }
  }
  return {path,fetch:handle,...(binding.teamPermissions===true?
    {collaboration:record=>cloudTeamResolver(api,binding,record)}:{})};
}
