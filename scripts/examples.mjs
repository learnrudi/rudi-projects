// Sample plans with static links to the public RUDI Workspace history.
import {scheduleSeries} from "../src/weekly.mjs";
import {validatePlan} from "../src/plan.mjs";

const month="2027-01";
const day=n=>month+"-"+String(n).padStart(2,"0");
const human=(name,role)=>({type:"human",name,role});
function agent(name,role,supervisor,skills,connectors,context,permissions){
  return {type:"agent",name,role,supervisor,skills,connectors,context,permissions};
}
function library(...files){
  return {folders:[],items:files.map(([title,filename,text,section],index)=>({
    id:"file-"+index,title,filename,section,data:Buffer.from(text).toString("base64")
  }))};
}
// The public merge history in the shared editor example through pull request 17.
function productLibrary(...files){
  const docs=library(...files);
  const titles=[
    "Editable plans and reviewed exports",
    "Stable header and tabs",
    "Compact schedule rows",
    "Simpler schedule layout",
    "Scoped project discovery and MCP",
    "Custom tabs and lists",
    "Section colors and quick add",
    "Sections, subtasks and scrolling",
    "Project links and parent completion",
    "Branding and document library",
    "Shared editor and viewer layout",
    "Gantt resize boundary fix",
    "Compact tasks and section filters",
    "Task details sidebar",
    "Connected tasks and team permissions",
    "Internal Cloud editor package",
    "Multi-year Gantt and date dragging"
  ];
  docs.folders.push("GitHub");
  titles.forEach((title,index)=>{
    const number=index+1;
    docs.items.push({id:"merge-"+number,title:"#"+number+" · "+title,type:"Pull request",
      folder:"GitHub",url:"https://github.com/learnrudi/rudi-projects/pull/"+number});
  });
  docs.taskLinks=[["file-0","revoke"],["file-1","drawer"],["merge-14","drawer"],["merge-16","package"]]
    .map(([documentId,taskId])=>({taskId,documentId}));
  return docs;
}
function work(group,id,name,member,start,end,status,notes,extra={}){
  return {group,id,name,assignee:member.name,lead:member.role,start:day(start),end:day(end),
    status,notes,needs:[],kind:"work",...extra};
}
function output(id,name,member,due,status,criteria,notes){
  return {id,name,owner:member.name,due:day(due),status,criteria,notes};
}

function productBuild(){
  const owner=human("Alex Rivera","Product lead");
  const engineer=human("Sam Lee","Engineer");
  const build=agent("Build Agent","Implementation",engineer.name,
    "Implement the task drawer and reuse the same task data in both views.",
    "Local Git checkout","Editor source, accessibility checklist, sample plans",
    "Prepare a local change for Sam. No publishing or merging.");
  const test=agent("Test Agent","Quality assurance",engineer.name,
    "Reproduce layout problems, check permissions and compare saved dates.",
    "Playwright, Node.js","Synthetic team, browser fixtures, acceptance checklist",
    "Use disposable test data only. Report failures to Sam.");
  const editor="Build the shared editor", access="Check team permissions", release="Review the release";
  const checklist="Open a task from both Tasks and Gantt. Change the dates once and compare both views.\n"+
    "Verify a viewer cannot save a change. Revoke an editor’s access and repeat the save.\n"+
    "Reopen the offline file with networking disabled. The edited task should still be there.";
  return validatePlan({
    type:"project",month,name:"Build RUDI Workspace",
    objective:"Give people and AI teammates a shared plan where every task has an owner and every decision has a human reviewer.",
    strategy:"Build one editor for Tasks and Gantt. Let the team inspect an agent’s assignment, change dates and check who can edit. Test the connected version separately from the offline file.",
    target:"A reviewer can follow a task from assignment to approval, verify both views agree and confirm that a viewer cannot edit it.",
    team:[owner,engineer,build,test],
    tasks:[
      work(editor,"spec","Define the human and agent handoff",owner,4,4,"Done","Agree on the supervisor, review step and evidence required for each task."),
      work(editor,"drawer","Build the task details drawer",build,5,7,"Done","Reuse the drawer across the task list and timeline.",{needs:["spec"]}),
      work(editor,"dates","Sync dates across both views",engineer,8,11,"Done","Open a task after moving its bar. Check the start and finish dates.",{needs:["drawer"]}),
      work(access,"read","Test read-only access",test,12,12,"Done","Try editing dates as a viewer in the isolated Cloud test workspace.",{needs:["dates"]}),
      work(access,"revoke","Check a revoked editor’s access",test,13,14,"In progress","Verify that a save from a stale tab is rejected after access changes.",{needs:["read"]}),
      work(access,"review","Review the permission tests",engineer,15,15,"Planned","Inspect the test report and resolve any unexpected writes.",{needs:["revoke"]}),
      work(release,"package","Package the standalone editor",build,18,19,"Planned","Generate one HTML file and open it offline.",{needs:["review"]}),
      work(release,"walk","Walk through the inbox example",owner,20,20,"Planned","Ask a teammate to find the flagged request and identify the reviewer.",{kind:"meeting",needs:["package"]}),
      work(release,"decision","Approve the release candidate",owner,21,21,"Planned","Review the evidence before making a release decision.",{kind:"decision",needs:["walk"]})
    ],
    deliverables:[
      output("drawer","Task drawer for Tasks and Gantt",engineer,11,"Accepted","Both views open the same task.","The reviewer can see dates, notes, owner and dependencies."),
      output("report","Permission test report",test,14,"In progress","Include a denied save after revocation.","Viewer check complete. Stale editor check pending."),
      output("bundle","Offline release candidate",build,19,"Planned","One self-contained HTML file passes the checklist.","Alex makes the release decision.")
    ],
    library:productLibrary(["Release acceptance checklist","acceptance.txt",checklist,release],
      ["Task handoff example","handoff.txt","Build Agent prepares the drawer. Sam reviews the change. Test Agent checks both views. Alex approves the release.",editor])
  });
}

function outreach(){
  const lead=human("Alex Rivera","Campaign lead");
  const rep=human("Jordan Park","Demo host");
  const research=agent("Research Agent","Job research",lead.name,
    "Identify repeated responsibilities and quote the relevant line in the opening.",
    "Job board export","Sample job descriptions and qualification criteria","Read only. Flag uncertain software matches.");
  const writer=agent("Outreach Agent","Message drafting",lead.name,
    "Draft a short invitation around one responsibility.","CRM, email drafts",
    "Qualified openings, approved wording and prior replies","Draft only. Stop on a reply or opt-out. Alex reviews every invitation.");
  const prep=agent("Demo Agent","Demo preparation",rep.name,
    "Turn the posting into a role, sample inbox and human review queue.",
    "RUDI Workspace","Selected posting, fictional messages and review rules","Use sample data only. Never sign in to customer systems.");
  const qualify="Select hiring teams", invite="Prepare invitations", demo="Run the demo";
  const targets=[
    ["avery","Avery Chen","Cedar Bay Supply","Support manager","Inbox Coordinator","Outlook, order system","Demo booked","Walk through the Role example",15],
    ["drew","Drew Bell","Juniper Field Co.","Operations lead","Service Coordinator","Shared mailbox","Replied","Jordan to answer the workflow question",13],
    ["robin","Robin Ellis","Amber Row Studio","Office manager","Client Services Assistant","Gmail, Sheets","Qualified","Review the proposed invitation",14],
    ["sky","Sky Miller","Lake & Fern","Customer care lead","Support Associate","Help desk","Qualified","Confirm the approval process",14]
  ];
  const prospects=targets.map(([id,name,company,role,opening,tools,stage,nextAction,date])=>({
    id,name,company,role,opening,tools,stage,nextAction,followUp:day(date),wave:"Inbox teams",owner:rep.name
  }));
  const sequences=[
    {id:"cedar",prospectId:"avery",name:"Inbox triage walkthrough",
      connection:"Avery, your Inbox Coordinator opening mentions routing requests and drafting replies. Could we show you that workflow in RUDI Workspace using a sample inbox?",
      followup:"In 20 minutes we can show a routine reply and a refund request that needs your approval. We’ll use fictional messages.",
      notes:"Example of the original invitation. A demo is booked. Stop follow-ups."},
    {id:"amber",prospectId:"robin",name:"Client requests and follow-up",
      subject:"A walkthrough for your client services team",
      email:"Hi Robin, your posting mentions tracking client requests in a shared sheet. Could we show how an agent could draft the daily follow-up list for your review? We can use sample requests and leave your accounts untouched.",
      notes:"Awaiting human review. No message sent."}
  ];
  return validatePlan({
    type:"campaign",month,name:"Reach hiring teams",
    objective:"Book two RUDI Workspace demos with teams hiring for shared inbox work.",
    strategy:"Start with job descriptions that mention sorting mail, drafting replies and escalating exceptions. Show each manager what their posting looks like as a role shared by people and AI teammates.",
    target:"Book two 20-minute demos and agree on one workflow to test with a hiring team.",
    team:[lead,rep,research,writer,prep],prospects,sequences,
    tasks:[
      work(qualify,"roles","Find openings with daily inbox work",research,4,5,"Done","Look for repeatable tasks with a clear human decision."),
      work(qualify,"approve","Select four hiring teams",lead,6,6,"Done","Review job evidence and exclude anyone who opted out.",{kind:"decision",needs:["roles"]}),
      work(invite,"copy","Draft two tailored invitations",writer,7,8,"Done","Link each draft to its sample prospect.",{needs:["approve"]}),
      work(invite,"review","Review Robin’s invitation",lead,13,13,"In progress","Check the job description against the draft in Sequences.",{needs:["copy"]}),
      work(invite,"reply","Answer Drew’s question",rep,13,13,"Planned","Explain that the demo uses fictional records. Pause further outreach."),
      work(demo,"setup","Build Avery’s inbox walkthrough",prep,12,14,"In progress","Open the Role example. Show how the refund request reaches a person.",{needs:["copy"]}),
      work(demo,"meeting","Show the Inbox Coordinator role",rep,15,15,"Planned","Walk through triage, draft review and escalation in 20 minutes.",{kind:"meeting",needs:["setup"]}),
      work(demo,"pilot","Choose a pilot workflow",lead,18,18,"Planned","Compare feedback with the responsibilities in the posting.",{kind:"decision",needs:["meeting"]})
    ],
    library:library(["Hiring team selection criteria","criteria.txt","Look for daily volume, named tools and an explicit handoff to a supervisor. Use a fictional opening and fictional contacts for practice.",qualify],
      ["20-minute demo agenda","agenda.txt","5 min · Read the job description.\n10 min · Follow a message from the sample inbox to human review.\n5 min · Identify a workflow to test.",demo])
  });
}

function inbox(){
  const manager=human("Avery Chen","Support manager");
  const employee=human("Jamie Brooks","Coordinator");
  const triage=agent("Triage Agent","Inbox triage",employee.name,
    "Match orders, classify requests and flag refunds or missing records.",
    "Outlook, order system (simulated)","Shared inbox, order log and routing guide",
    "Read only. Route refunds to Avery and unmatched orders to Jamie.");
  const draft=agent("Reply Agent","Drafting",employee.name,
    "Draft a reply using confirmed order information and approved language.",
    "Outlook drafts (simulated)","Matched orders, reply guide and open requests",
    "Draft only. Jamie reviews every reply. Never promise a refund or send a message.");
  const sort="Triage the inbox", replies="Prepare and review replies", exceptions="Resolve exceptions", report="Report on open requests";
  const strategy="Manage Cedar Bay Supply’s shared customer inbox every weekday. Match messages to orders, draft replies to routine questions and route refunds to the support manager. Keep a record of unresolved requests and prepare a Friday summary.";
  const queue="Ticket,Request,Order,Route\nT-41,Where is my order?,1841,Draft\nT-42,Please send a receipt,1842,Draft\nT-43,Can I get a refund?,1843,Manager\nT-44,Tracking request,Unknown,Coordinator";
  const orders="Order,Status,Details\n1841,Shipped,Expected January 14\n1842,Delivered,Receipt available\n1843,Delivered,Refund requested";
  const rules="Match the order before drafting. Jamie reviews every reply before sending. Ask Jamie for missing order details. Only Avery can decide a refund. Record the outcome in the handoff.";
  let role=validatePlan({
    type:"role",month,name:"Inbox Coordinator",
    objective:"Give every customer request an owner by noon. Keep replies and refund decisions with the support team.",
    strategy,target:"Review every weekday queue by noon, send only approved replies and give each unresolved request a named owner before close.",
    team:[manager,employee,triage,draft],
    tasks:[
      ...["Mon","Tue","Wed","Thu","Fri"].map((label,i)=>work(sort,"triage-"+i,label+" · Sort morning messages",triage,11+i,11+i,i<3?"Done":"Planned",
        i===2?"Four messages. Two routine requests, one refund for Avery and one missing order for Jamie. See Wednesday inbox in Library.":"Check new messages at 9 AM. Match order numbers and route exceptions before noon.",
        {sources:"Shared inbox, order log"})),
      work(replies,"draft","Wed · Draft two routine replies",draft,13,13,"Done","T-41 is due January 14. T-42 has a receipt on file. Draft both for Jamie.",{sources:"Order log, reply guide"}),
      work(replies,"review","Wed · Review replies before sending",employee,13,13,"In progress","Read the two drafts in Deliverables. Confirm the delivery estimate and receipt before approving each reply.",{sources:"Drafts, order log"}),
      work(exceptions,"refund","Decide refund request T-43",manager,13,13,"Planned","The customer asks for a refund on order 1843. The order was delivered. Review eligibility and record the decision. No credit has been issued.",{kind:"decision",sources:"T-43, order 1843"}),
      work(exceptions,"lookup","Find the order for T-44",employee,13,14,"Blocked","Tracking request has no order number. Waiting for the customer to provide it. Do not guess a match.",{sources:"T-44, order log"}),
      work(report,"summary","Fri · Prepare the weekly handoff",employee,15,15,"Planned","List open tickets, next actions and owners. Include the refund outcome or mark it pending.",{sources:"Triage log, approvals"})
    ],
    deliverables:[
      output("log","Wednesday triage log",triage,13,"Accepted","Each request has a route and owner.","T-41 and T-42 to Jamie for review. T-43 to Avery for a refund decision. T-44 to Jamie for the missing order number."),
      output("reply","Two replies for Jamie to review",draft,13,"In review","Check the order details before sending.","T-41 · Your order has shipped and is expected on January 14.\n\nT-42 · We located your receipt for order 1842. We can send a copy to the address on file."),
      output("hold","T-44 tracking response",employee,14,"Blocked","Match the request to a confirmed order number.","Waiting for order details. Do not disclose another customer’s information."),
      output("weekly","Weekly inbox handoff",employee,15,"Planned","Name an owner and next action for every open ticket.","Carry unresolved requests into Monday’s queue.")
    ],
    library:library(["Inbox Coordinator job description","role.txt",strategy],["Wednesday inbox","inbox.csv",queue,sort],
      ["Order log","orders.csv",orders,sort],["Routing and reply guide","guide.txt",rules,replies])
  });
  for(const t of role.tasks){
    if(t.status==="Done"){t.completedOn=t.end;t.review="correct"}
    if(t.id.startsWith("triage-")||t.id==="summary")role=scheduleSeries(role,"tasks",t.id,"weekly");
  }
  return validatePlan(scheduleSeries(role,"deliverables","weekly","weekly"));
}

export function examplePlans(){
  return [productBuild(),outreach(),inbox()];
}
