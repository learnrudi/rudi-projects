// Standalone company snapshots can contain timed meetings (format 7).
// Keep this compatibility code outside the hosted and registry formats.
const knownMeetingZones=new Set(["UTC"]);
export function meetingFields({kind,startTime,endTime,timeZone}){
  if(startTime===undefined&&endTime===undefined&&timeZone===undefined)return {};
  if(kind!=="meeting")throw Error("Only meetings can have start and end times.");
  const valid=t=>typeof t==="string"&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t);
  if(!valid(startTime)||!valid(endTime))throw Error("Enter both start and end times or clear both.");
  if(endTime<=startTime)throw Error("End time must be later than start time on the same day.");
  if(!knownMeetingZones.has(timeZone)){
    try{
      if(typeof timeZone!=="string"||timeZone.length>80||!timeZone.includes("/"))throw Error();
      new Intl.DateTimeFormat("en",{timeZone});
      knownMeetingZones.add(timeZone);
    }catch{throw Error("Choose a valid meeting time zone.")}
  }
  return {startTime,endTime,timeZone};
}

function meetingClock(time){
  const hour=Number(time.slice(0,2));
  return (hour%12||12)+time.slice(2)+(hour<12?" AM":" PM");
}
function meetingTimeLabel(t){
  if(t.kind!=="meeting"||!t.startTime||!t.endTime||!t.timeZone)return "";
  return meetingClock(t.startTime)+" – "+meetingClock(t.endTime)+" · "+t.timeZone.split("/").at(-1).replaceAll("_"," ");
}

function showCalendarClock(summary,item){
  if(!item.startTime)return;
  const clock=add(summary,"small","calTime",meetingClock(item.startTime));
  summary.prepend(clock);
  summary.title=item.name+" · "+meetingTimeLabel(item);
}

function meetingTimeFields(form,field,kind,t){
  const start=field("Start time","time",t.startTime??"");
  const end=field("End time","time",t.endTime??"");
  const zone=field("Time zone","select","");
  const row=add(form,"div","meetingZone");
  row.append(zone.parentElement);
  const clear=action(row,"Clear times",()=>{
    start.value=end.value="";
    refresh();
    start.focus();
  });
  function refresh(){
    const meeting=kind.value==="meeting";
    for(const input of [start,end]){
      input.parentElement.hidden=!meeting;
      input.disabled=!meeting;
    }
    row.hidden=!meeting;
    clear.disabled=!start.value&&!end.value&&!start.validity.badInput&&!end.validity.badInput;
    if(!meeting||zone.options.length)return;
    const local=Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC";
    const selected=t.timeZone||local;
    const choices=new Set([selected,local,"UTC",...(Intl.supportedValuesOf?.("timeZone")??[])]);
    for(const key of choices)add(zone,"option","",key.replaceAll("_"," ")).value=key;
    zone.value=selected;
  }
  kind.addEventListener("change",refresh);
  for(const input of [start,end])input.addEventListener("input",refresh);
  refresh();
  return task=>{
    if(kind.value==="meeting"&&(start.value||end.value)){
      task.startTime=start.value;
      task.endTime=end.value;
      task.timeZone=zone.value;
    }else{
      delete task.startTime;
      delete task.endTime;
      delete task.timeZone;
    }
  };
}
