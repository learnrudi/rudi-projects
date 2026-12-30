// Consume only normalized application events on stdin. Each operator stream
// belongs to one deployment. Never accept or forward raw provider logs.
import {createInterface} from "node:readline";
import {pathToFileURL} from "node:url";
import {incidentMonitor} from "./incident-state.mjs";

export {incidentMonitor};

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const observe=incidentMonitor();
  for await(const line of createInterface({input:process.stdin})){
    try{
      const transition=observe(JSON.parse(line));
      if(transition)console.log(JSON.stringify(transition));
    }catch{process.exitCode=1;console.error("Skipped invalid diagnostic input.")}
  }
}
