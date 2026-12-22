import {setTimeout as delay} from "node:timers/promises";
import {checkMinutes,reportChanges} from "../src/task-manager.mjs";

// A foreground session only. Never install a scheduler or persist source data.
export async function monitor(read,minutes,checks,emit,wait=delay){
  if(!checkMinutes.includes(minutes)||!Number.isSafeInteger(checks)||checks<2||checks>1000){
    throw Error("Use --every "+checkMinutes.join(", ")+" minutes and --checks 2 to 1000.");
  }
  const initial=read();
  if(!initial.supervisor)throw Error("Monitoring requires one human project owner.");
  emit(initial);
  let previous=initial;
  for(let i=1;i<checks;i++){
    await wait(minutes*60000);
    const next=read();
    const changes=reportChanges(previous,next);
    const {id,revision,checkedAt,counts,attention}=next;
    emit({id,revision,checkedAt,counts,attention,changes});
    previous=next;
  }
}
