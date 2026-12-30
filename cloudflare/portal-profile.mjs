import {checksum} from "./storage.mjs";

export const portalTabs=["overview","team","gantt","tasks","library"];
// Keep the sealed review and every implicit grant at their original five areas.
// The two new layouts are opt-in projections of those same reviewed rows.
export const viewerAreas=/* @__PURE__ */ portalTabs.concat("board","calendar");
export const profileKey=digest=>"portal/v1/"+digest+".json";

export function themeCSS(colors={}){
  const rules=[];
  for(const [key,value] of Object.entries(colors)){
    if(!/^(?:ink|slate|sub|line|page|paper|wash|grid|shell|deep-teal|teal|blue|phase-(?:tint-)?[0-4])$/.test(key)||
       typeof value!=="string"||!/^(?:#[a-f0-9]{3}(?:[a-f0-9]{3})?|var\(--blue\))$/i.test(value))
      throw Error("Invalid portal color");
    rules.push("--"+key+":"+value);
  }
  const axis=colors.shell?".axis {background:var(--shell);color:#fff}\n#chart .axis {--sub:#f3f6fc;color:#fff} #chart .axis :is(.axisname,.axislead,button) {color:inherit}":"";
  return ":root{"+rules.join(";")+"}\n"+axis;
}

export function checkProfile(profile){
  const {version,host,client,slug,review,pdf,meetings,colors}=profile;
  if(version!==1||!/^[-a-z0-9]+\.learnrudi\.com$/.test(host)||!/^[-a-z0-9]+$/.test(client)||
    !/^[a-z0-9][-a-z0-9]{0,78}[a-z0-9]$/.test(slug)||slug==="projects"||
    !Array.isArray(meetings)||!Array.isArray(review?.workspace?.documents)||
    !portalTabs.every(k=>review.tabs[k]==="view")||
    Object.keys(review.tabs).some(k=>!portalTabs.includes(k)&&review.tabs[k]!=="hidden"))
    throw Error("Invalid portal contract");
  const documents=review.workspace.documents;
  const prefix="/"+slug+"/library/";
  if(documents.length!==Object.keys(pdf).length||Object.entries(pdf).some(([path,digest])=>
    !path.startsWith(prefix)||!/^[a-zA-Z0-9_-]+\.pdf$/.test(path.slice(prefix.length))||
    !/^[a-f0-9]{64}$/.test(digest)||!documents.some(d=>d.url==="https://"+host+path)))
    throw Error("Invalid approved document");
  themeCSS(colors);
  return profile;
}

export async function decodeProfile(bytes,digest){
  if(bytes.byteLength>1800000||await checksum(bytes)!==digest)throw Error("Unverified portal profile");
  return checkProfile(JSON.parse(new TextDecoder().decode(bytes)));
}
