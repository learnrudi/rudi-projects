const element=id=>document.getElementById(id);
function make(parent,tag,cls,text){
  const item=document.createElement(tag);
  if(cls)item.className=cls;
  if(text!==undefined)item.textContent=text;
  parent.append(item);
  return item;
}

const dayMs=86400000;
const day=value=>Date.parse(value)/dayMs;
const date=value=>new Date(value*dayMs);
const local=new Date();
const today=Date.UTC(local.getFullYear(),local.getMonth(),local.getDate())/dayMs;
const shortDate=new Intl.DateTimeFormat("en-US",{timeZone:"UTC",month:"short",day:"numeric"});
const longDate=new Intl.DateTimeFormat("en-US",{timeZone:"UTC",month:"short",day:"numeric",year:"numeric"});
const monthDate=new Intl.DateTimeFormat("en-US",{timeZone:"UTC",month:"short",year:"numeric"});

function span(rows){
  if(!rows.length)return null;
  let start=Infinity,end=-Infinity;
  for(const row of rows){
    start=Math.min(start,row.from);
    end=Math.max(end,row.to);
  }
  return {start,end};
}

function dates({start,end},full=false){
  const format=full||date(start).getUTCFullYear()!==date(end).getUTCFullYear()?longDate:shortDate;
  return format.format(date(start))+(start===end?"":" – "+format.format(date(end)));
}

// Calendar arithmetic uses inclusive UTC dates. Only today's label uses the browser's local date.
function calendar(range){
  const {start,end}=range??{start:today,end:today};
  const first=start-(date(start).getUTCDay()+6)%7;
  const days=Math.max(14,7*Math.ceil((end-first+1)/7));
  const position=value=>100*(value-first)/days+"%";
  return {first,days,position,hasToday:today>=first&&today<first+days};
}

function drawAxis(axis,{first,days,position},scale){
  axis.replaceChildren();
  const pixel=Math.max(1,axis.clientWidth)/days;
  const daily=scale==="days";
  const step=daily?1:7*Math.max(1,Math.ceil(38/(pixel*7)));
  const grid=element("grid").style;
  grid.setProperty("--tick",100*step/days+"%");
  grid.setProperty("--now",position(today+.5));
  for(let d=first;d<first+days;d+=step){
    const width=Math.min(step,first+days-d);
    const text=date(d).getUTCDate();
    if(!daily&&width*pixel<37)continue;
    const mark=make(axis,"span","tick",text);
    mark.style.left=position(d);
    mark.style.width=100*width/days+"%";
    if(today>=d&&today<d+step)mark.classList.add("current");
  }
  let d=first;
  while(d<first+days){
    const month=date(d);
    const next=Date.UTC(month.getUTCFullYear(),month.getUTCMonth()+1,1)/dayMs;
    const width=Math.min(next,first+days)-d;
    const caption=width*pixel>72?monthDate.format(month):monthDate.format(month).slice(0,3);
    const head=make(axis,"span","month",width*pixel<32?"":caption);
    head.style.left=position(d);
    head.style.width=100*width/days+"%";
    d=next;
  }
}
