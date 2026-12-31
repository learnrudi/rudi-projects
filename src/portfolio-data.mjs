// Only selected, readable schedules enter this projection. A hosted slug is not
// evidence that a project is the one referenced by a local folder and project ID.
import {prerequisiteKey} from "./prerequisites.mjs";

function schedule({slug,name,path,tasks,sections}){
  const rows=tasks.map(({name,group,start,end,kind,status})=>({name,group,start,end,kind,status}));
  const groups=[...new Set([...(sections??[]),...rows.map(row=>row.group)])];
  return {slug,name,...(path?{path}:{}),groups,rows};
}

function indexTasks(records,projects){
  const bySource=new Map();
  const byProject=records.map(({tasks,workspace,project},i)=>{
    const local=new Map();
    for(const [j,task] of tasks.entries()){
      const entry={i,task,row:projects[i].rows[j]};
      local.set(task.id,entry);
      if(!workspace||!project)continue;
      const key=prerequisiteKey({workspace,project,task:task.id});
      // Ambiguous identities must never select an arbitrary project.
      bySource.set(key,bySource.has(key)?null:entry);
    }
    return local;
  });
  return {byProject,bySource};
}

// Only linked endpoints need task anchors. No source IDs, counts or metadata
// from a missing or restricted project may cross into the rendered document.
export function portfolioSchedules(records){
  records=records.map(record=>({...record,tasks:record.tasks.filter(t=>!t.retired)}));
  const projects=records.map(schedule);
  const {byProject,bySource}=indexTasks(records,projects);
  for(const [index,local] of byProject.entries()){
    for(const {task,row} of local.values()){
      const linked=new Set();
      const include=entry=>{
        if(!entry||entry.row===row){row.unavailable=true;return}
        linked.add(entry);
      };
      for(const item of [task,local.get(task.parentId)?.task]){
        if(!item)continue;
        if(item.hiddenPrerequisites)row.unavailable=true;
        for(const ref of item.prerequisites??[]){
          const source=bySource.get(prerequisiteKey(ref));
          include(source?.i===index?null:source);
        }
        for(const id of item.needs??[])include(local.get(id));
      }
      if(!linked.size)continue;
      row.anchor=task.id;
      row.requires=Array.from(linked,source=>{
        source.row.anchor=source.task.id;
        return [source.i,source.task.id];
      });
    }
  }
  return projects;
}
