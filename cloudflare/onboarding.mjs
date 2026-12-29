const reservedCompanyNames=new Set(["www","api","cdn","mail","rudi","rudi-online","workspace","workspace-mcp",
  "project-files","demo","staging","admin","app","auth","mcp","workspace-staging","workspace-mcp-staging"]);

export function companyLabel(text){
  return text.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
}

export function validCompanyLabel(client){
  return /^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(client)&&!reservedCompanyNames.has(client)&&
    !client.endsWith("-projects")&&!client.startsWith("xn--");
}

// Keep host selection independent from the provider resource names.
export function organizationResources(client,style="workspace"){
  if(style!=="workspace"&&style!=="projects")throw Error("Unknown resource naming in launch receipt.");
  const worker=client+"-"+style;
  const bucket=worker+"-files";
  if(bucket.length>63)throw Error("Use at most 47 URL characters for a new organization.");
  return {worker,database:worker+"-db",bucket};
}

export function customerDraft(input){
  const {client,project,month,mode,version}=input??{};
  if(version!==1||Object.keys(input).sort().join()!=="client,mode,month,project,version"||
      !["campaign","project","portal"].includes(mode)||typeof month!=="string"||
      !/^\d{4}-(0[1-9]|1[012])$/.test(month))throw Error("Check the setup format, type and month.");
  for(const [text,max] of [[client,48],[project,80]]){
    if(typeof text!=="string"||text!==text.trim()||text.length>max||/[\x00-\x1f\x7f]/.test(text)||
       companyLabel(text).length<2)throw Error("Check both names. Each needs at least two URL characters.");
  }
  const label=companyLabel(client);
  if(/^xn--/i.test(client)||!validCompanyLabel(label))throw Error("This organization address is reserved. Choose another name.");
  if(mode==="portal"&&["projects","task-manager","cdn-cgi"].includes(companyLabel(project)))
    throw Error("Choose another name for the portal project.");
  return {draft:{version,client,project,month,mode},host:label+".learnrudi.com",...organizationResources(label)};
}
