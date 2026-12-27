// Only these fixed paths are used. File names and document text stay in text nodes.
const previewIcons={
  close:"M6 6l12 12M6 18L18 6",previous:"M15 5l-7 7 7 7",next:"M9 5l7 7-7 7",
  up:"M5 15l7-7 7 7",down:"M5 9l7 7 7-7",
  download:"M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  external:"M14 4h6v6M20 4L10 14M10 5H4v15h15v-6",
  expand:"M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5",
  collapse:"M9 4v5H4m11-5v5h5M4 15h5v5m6 0v-5h5",
  zoomIn:"M5 12h14M12 5v14",zoomOut:"M5 12h14",
  width:"M3 5v14M21 5v14M6 12h12m-9-3-3 3 3 3m6-6 3 3-3 3",
  fit:"M5 3h14v18H5zM9 9l3-3 3 3m-6 6 3 3 3-3",
  pages:"M3 4h18v16H3zM10 4v16M6 8h1m-1 4h1m-1 4h1",
  find:"M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM16 16l5 5"
};
function previewIcon(node,key,label){
  node.setAttribute("aria-label",label);
  node.title=label;
  const ns="http://www.w3.org/2000/svg";
  const svg=document.createElementNS(ns,"svg");
  svg.setAttribute("aria-hidden","true");
  svg.setAttribute("viewBox","0 0 24 24");
  const path=document.createElementNS(ns,"path");
  path.setAttribute("d",previewIcons[key]);
  svg.append(path);
  node.replaceChildren(svg);
  return node;
}
function previewButton(parent,key,label,run,cls=""){
  return previewIcon(button(parent,cls,label,run),key,label);
}

function previewHeader(dialog,files,move){
  const bar=add(dialog,"div","previewBar");
  const close=previewButton(bar,"close","Close preview",()=>dialog.close(),"previewClose");
  const badge=add(bar,"span","fileBadge");
  const info=add(bar,"div","previewInfo");
  info.setAttribute("aria-live","polite");
  const title=add(info,"h2");
  title.id="previewTitle";
  const details=add(info,"div","previewMeta");
  const nav=add(bar,"div","previewNav");
  nav.hidden=files.length<2;
  const back=previewButton(nav,"previous","Previous file",()=>move(-1));
  const position=add(nav,"span");
  const next=previewButton(nav,"next","Next file",()=>move(1));
  const controls=add(bar,"div","previewControls");
  const open=previewIcon(add(controls,"a","previewOpen"),"external","Open in new tab");
  open.target="_blank";
  open.rel="noopener noreferrer";
  const download=previewIcon(add(controls,"button","previewDownload"),"download","Download");
  const full=previewButton(controls,"expand","Full screen",()=>{
    const expanded=dialog.classList.toggle("expanded");
    previewIcon(full,expanded?"collapse":"expand",expanded?"Exit full screen":"Full screen");
  },"previewExpand");
  function reset(index){
    const file=files[index];
    open.hidden=download.hidden=true;
    open.removeAttribute("href");
    download.disabled=false;
    back.disabled=index===0;
    next.disabled=index===files.length-1;
    position.textContent=(index+1)+" / "+files.length;
    nav.setAttribute("aria-label","File "+(index+1)+" of "+files.length);
    title.textContent=title.title=file.title;
    details.textContent=file.filename;
    const format=file.filename.split(".").pop().toUpperCase();
    badge.textContent=badge.dataset.kind=/^[A-Z0-9]{1,4}$/.test(format)?format:"FILE";
  }
  return {reset,close,open,download,details};
}
