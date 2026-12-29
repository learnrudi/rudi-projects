import {projectsExample} from "./projects-example.mjs";
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {createPlan,encodePlan} from '../src/plan.mjs';
import {build} from './package.mjs';

const team=[['Iris Chen','Program director'],['Miles Reed','Learning design'],['Ada Brooks','Partnerships'],['Sam Vega','Evaluation']].map(([name,role],i)=>({id:String(i+1),name,role,type:'human'}));
const item=([group,name,start,end,owner,status='Planned',notes='',kind='work',needs=[]],i)=>({id:'t'+(i+1),group,name,start,end,assignee:team[owner].name,lead:team[owner].role,status,kind,notes,needs});
const s=['Program design','Recruitment','Live workshops','Showcase'];
const tasks=[
[0,'Interview instructors','01-04','01-08',0,'Done'],
[0,'Build workshop materials','01-06','01-22',1,'Done'],
[0,'Approve the curriculum','01-25','01-25',0,'Done','', 'decision',['t2']],
[1,'Invite student teams','01-11','01-29',2,'Done'],
[1,'Match mentors and teams','02-01','02-12',2,'In progress','', 'work',['t4']],
[2,'Run the first lab','02-15','02-19',1,'Planned','', 'work',['t3','t5']],
[2,'Coach student projects','02-22','03-12',1,'Planned','', 'work',['t6']],
[2,'Review student portfolios','03-08','03-19',3,'Planned'],
[3,'Prepare the exhibition','03-08','03-24',2,'Planned'],
[3,'Campus demo day','03-25','03-25',0,'Planned','', 'decision',['t8','t9']],
[3,'Publish cohort outcomes','03-26','03-31',3,'Planned','', 'work',['t10']]
].map(([group,startName,start,end,...rest],i)=>item([s[group],startName,'2027-'+start,'2027-'+end,...rest],i));
const plan={...createPlan('Campus AI Fellowship · Pilot','2027-01'),team,tasks};
plan.objective='Launch six student teams across three campuses and present working prototypes on March 25.';
plan.strategy='Each team will pair with a mentor for six weeks. Instructors lead weekly labs. The student teams interview community partners, test a prototype, and present what changed after testing.';
plan.target='24 students complete the program. Each team demonstrates a prototype and documents at least three interviews.';
plan.team.push({name:'Scout',type:'agent',role:'Research assistant',skills:'Summarize feedback and flag gaps in the interview notes.',context:'Spring pilot, six student teams',supervisor:'Miles Reed',permissions:'Draft summaries for instructor review.'});
plan.tasks.push(
 ...[['t2','Collect workshop examples','01-06','01-11',1,'Done'],['t2','Write the facilitator guide','01-12','01-22',0,'Done'],['t5','Confirm mentor availability','02-01','02-04',2,'Done'],['t5','Prepare six mentor pairings','02-05','02-10',4,'In progress'],['t5','Confirm team introductions','02-11','02-12',0,'Planned']].map(([parentId,name,start,end,owner,status],i)=>({...item([tasks.find(t=>t.id===parentId).group,name,'2027-'+start,'2027-'+end,owner,status],i+11),parentId})),
 item([s[2],'Mentor check-in','2027-03-03','2027-03-03',0,'Planned','Review the first prototype from each team.','meeting'],16)
);
plan.tasks[4].notes='Aim for one mentor per team. Confirm each pairing before sending introductions.';
plan.tasks[7].assignee='Scout';
plan.tasks[7].notes='Summarize themes in student portfolios. Miles checks the findings before review.';
plan.deliverables=[{id:'pilot',name:'Facilitator guide',owner:'Miles Reed',due:'2027-01-22',status:'Accepted',criteria:'Each lab has a worked example and a practice exercise.'},{id:'pairs',name:'Mentor roster',owner:'Ada Brooks',due:'2027-02-12',status:'In review',criteria:'Each student team has a mentor.'},{id:'recap',name:'Impact report',owner:'Sam Vega',due:'2027-03-31',status:'Planned',criteria:'Six project outcomes and a summary of interview findings.'}];
plan.library={folders:['Planning','Workshops'],items:[['Cohort brief','Planning',plan.objective+'\n\n'+plan.strategy+'\n\n'+plan.target],['Facilitator guide','Workshops','1. Choose a campus problem.\n2. Interview three people it affects.\n3. Draw a prototype and test it.\n4. Explain how the feedback changed the design.'],['Demo day agenda','Workshops','March 25\n10 am | Welcome\n10:10 | Six student presentations\n11:10 | Mentor feedback\n11:30 | Closing remarks']].map(([title,folder,contents],i)=>({id:'doc'+i,folder,title,filename:title+'.txt',data:Buffer.from(contents).toString('base64')}))};
plan.tabs=[{id:'library',visible:true},{id:'custom-decisions',name:'Decisions',visible:true,items:[{name:'Approve workshop outline',notes:'Instructors signed off on the four labs.',done:true},{name:'Confirm mentor rotation',notes:'Review the proposed matches with campus leads.',done:false},{name:'Select demo day venue',notes:'Compare seating and equipment at two locations.',done:false}]},{id:'deliverables',visible:true},{id:'analytics',visible:true}];
const names=['overview','team','gantt','tasks','library','custom-decisions','deliverables','analytics'];
for(const [i,member] of team.slice(0,4).entries()){
  const role=i===0?'owner':i===3?'viewer':'contributor';
  const tabs=Object.fromEntries(names.map(key=>[key,role==='owner'||role==='contributor'&&
    ['gantt','tasks','library','deliverables'].includes(key)?'edit':'view']));
  member.access={role,tabs};
}
plan.tasks[4].comments=[{at:'2027-02-04T14:00:00Z',text:'All six mentors confirmed. Share the pairings with campus leads before introductions.'}];
plan.library.folders.push('Decisions');
plan.library.items[0].folder='';
plan.library.items[1].folder='';
plan.library.items[1].section='Program design';
plan.library.items[2].folder='';
plan.library.items[2].section='Showcase';
plan.library.items.push({id:'guide',title:'Accessibility guidelines',folder:'Decisions',type:'Website',url:'https://www.w3.org/WAI/'},
  {id:'review',title:'Workshop reading list',folder:'Workshops',type:'Reference',url:'https://www.nist.gov/itl/ai-risk-management-framework'});
const roadmap={...plan,name:'Campus AI Fellowship · Eight-year plan',endDate:'2034-12-31',
  tasks:[...tasks,...Array.from({length:8},(_,i)=>item(['Annual review','Cohort '+(i+1)+' evaluation',
    (2027+i)+'-05-01',(2027+i)+'-11-30',3],17+i))]};
const examples=new Map([['/pilot',plan],['/roadmap',roadmap],['/projects',projectsExample()]]);
const read=(name,format='utf8')=>readFileSync(new URL(name,import.meta.url),format);
const launch=read('launch-preview.html')
  .replace('</style>',()=>read('../src/select.css')+'</style>')
  .replace('__WORDMARK__',()=>read('../assets/rudi-wordmark.svg','base64'))
  .replace('__PREVIEW__',()=>read('../cloudflare/onboarding.mjs')+'\n'+read('launch-form.mjs'));
const server=createServer((req,res)=>{
  const sample=examples.get(req.url);
  const gallery=req.url==='/'||req.url.startsWith('/?');
  if(req.method!=='GET'||(!gallery&&!sample&&req.url!=='/launch')){res.writeHead(404);return res.end()}
  const edition=req.url==='/projects'?'projects-build-v2':'fellowship-'+req.url.slice(1);
  const html=gallery?build():sample?build({snapshot:encodePlan(sample,edition),mode:'editor'}):launch;
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
  res.end(html);
});
server.listen(0,'127.0.0.1',()=>{
  const origin='http://127.0.0.1:'+server.address().port;
  examples.get('/projects').links.unshift({id:'preview',title:'Preview Cloudflare setup',url:origin+'/launch',
    description:'Local demo only. This link expires when the demo server stops.'});
  for(const route of [...examples.keys(),'/launch','/'])console.log(origin+route);
});
