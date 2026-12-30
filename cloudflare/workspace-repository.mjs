// Both names refer to one public repository. Never discover it through a name redirect.
export const workspaceRepoId=1502514107;
export const repositoryPath="repositories/"+workspaceRepoId;
export const originalRepo="learnrudi/rudi-projects";
const aliases=[originalRepo,"learnrudi/rudi-workspace"];

export function workspaceName(name){
  return typeof name==="string"&&aliases.includes(name.toLowerCase());
}

export function currentRepository(project){
  if(project?.id!==workspaceRepoId||!aliases.includes(project.full_name)||project.default_branch!=="main"||
    project.private!==false||project.fork!==false)throw Error("Unexpected Workspace repository");
  return project.full_name;
}
