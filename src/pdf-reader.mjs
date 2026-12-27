// Restore only explicit HTTPS links. PDF actions, forms and embedded content stay inert.
async function pdfLinks(page,viewport,node,signal){
  const links=await page.getAnnotations({intent:"display"});
  if(signal.aborted)return;
  for(const {subtype,url,rect} of links){
    if(subtype!=="Link"||!url||!URL.canParse(url)||!Array.isArray(rect))continue;
    const target=new URL(url);
    if(target.protocol!=="https:"||target.username||target.password)continue;
    const matrix=new DOMMatrix(viewport.transform);
    const {x,y}=matrix.transformPoint({x:rect[0],y:rect[1]});
    const {x:x2,y:y2}=matrix.transformPoint({x:rect[2],y:rect[3]});
    const link=add(node,"a","pdfLink");
    link.href=target.href;
    link.title=target.href;
    link.setAttribute("aria-label","Open link to "+target.hostname+" in a new tab");
    link.target="_blank";
    link.rel="noopener noreferrer";
    Object.assign(link.style,{left:Math.min(x,x2)+"px",top:Math.min(y,y2)+"px",
      width:Math.abs(x2-x)+"px",height:Math.abs(y2-y)+"px"});
  }
}

// Keep canvases only around the viewport, including in the thumbnail rail.
function pdfSurfaces(pdf,root,nodes,thumb,signal,search){
  const jobs=new Map();
  function clear(node){
    jobs.get(node)?.abort();
    jobs.delete(node);
    node.replaceChildren();
  }
  async function draw(node,job){
    const number=Number(node.dataset.page);
    const page=await pdf.getPage(number);
    job.throwIfAborted();
    const natural=page.getViewport({scale:1});
    const scale=node.clientWidth/natural.width;
    const viewport=page.getViewport({scale});
    node.style.aspectRatio=natural.width+" / "+natural.height;
    const limit=thumb?80000:6000000;
    const ratio=Math.min(2,window.devicePixelRatio,Math.sqrt(limit/(viewport.width*viewport.height)),
      8192/Math.max(viewport.width,viewport.height));
    const canvas=add(node,"canvas");
    canvas.width=Math.max(1,Math.round(viewport.width*ratio));
    canvas.height=Math.max(1,Math.round(viewport.height*ratio));
    const render=page.render({canvas,viewport,transform:[ratio,0,0,ratio,0,0],annotationMode:0});
    job.addEventListener("abort",()=>render.cancel(),{once:true});
    await render.promise;
    job.throwIfAborted();
    canvas.dataset.rendered="true";
    if(thumb)return;
    const text=add(node,"div","pdfText");
    text.style.setProperty("--total-scale-factor",scale);
    const layer=new globalThis.pdfjsLib.TextLayer({textContentSource:page.streamTextContent(),container:text,viewport});
    job.addEventListener("abort",()=>layer.cancel(),{once:true});
    await layer.render();
    job.throwIfAborted();
    search.paint(number,text);
    await pdfLinks(page,viewport,node,job);
  }
  function start(node){
    clear(node);
    const controller=new AbortController();
    jobs.set(node,controller);
    draw(node,controller.signal).catch(()=>{
      if(!controller.signal.aborted&&!node.querySelector("[data-rendered]")){
        node.replaceChildren();
        add(node,"p","previewMessage",thumb?"—":"Could not render this page. Try opening the original.");
      }
    });
  }
  const observer=new IntersectionObserver(entries=>{
    if(signal.aborted)return;
    for(const entry of entries){
      if(entry.isIntersecting)start(entry.target);
      else clear(entry.target);
    }
  },{root,rootMargin:thumb?"100px 0px":"140px 0px"});
  nodes.forEach(node=>observer.observe(node));
  signal.addEventListener("abort",()=>{
    observer.disconnect();
    for(const node of jobs.keys())clear(node);
  },{once:true});
  return ()=>{for(const node of [...jobs.keys()])start(node)};
}

async function pdfReader(root,bytes,signal){
  const status=add(root,"p","previewMessage","Opening PDF…");
  const pdf=await readPDF(bytes,signal);
  const first=(await pdf.getPage(1)).getViewport({scale:1});
  signal.throwIfAborted();
  if(pdf.numPages>5000||!first.width||!first.height)throw Error("Unsupported page count or size");
  status.remove();
  const tools=add(root,"div","pdfTools");
  const stage=add(root,"div","pdfStage");
  const rail=add(stage,"div","pdfRail");
  rail.setAttribute("aria-label","Thumbnails");
  const view=add(stage,"div","pdfScroll");
  view.tabIndex=0;
  view.setAttribute("aria-label","PDF pages");
  const stack=add(view,"div","pdfStack");
  let current=1,mode="auto",scale=1;
  const mobile=()=>root.clientWidth<=700;
  const toggle=previewButton(tools,"pages","Page thumbnails",()=>showRail(rail.hidden));
  function showRail(show){
    rail.hidden=!show;
    toggle.setAttribute("aria-pressed",String(show));
    if(show)centerThumb();
  }
  const pager=add(tools,"div","pdfPager");
  const prev=previewButton(pager,"up","Previous page",()=>go(current-1));
  const input=add(pager,"input");
  input.setAttribute("aria-label","Page number");
  input.inputMode="numeric";
  input.value="1";
  input.onchange=()=>go(Number(input.value));
  input.onkeydown=e=>{if(e.key==="Enter")input.blur()};
  add(pager,"span","","/ "+pdf.numPages);
  const next=previewButton(pager,"down","Next page",()=>go(current+1));
  const zoom=add(tools,"div","pdfZoom");
  const less=previewButton(zoom,"zoomOut","Zoom out",()=>resize(scale/1.25));
  const value=add(zoom,"span");
  const more=previewButton(zoom,"zoomIn","Zoom in",()=>resize(scale*1.25));
  previewButton(zoom,"width","Fit width",()=>resize("width"));
  previewButton(zoom,"fit","Fit page",()=>resize("page"),"pdfFit");
  const search=pdfSearch(pdf,tools,root,go,signal);
  const pages=[],thumbs=[];
  for(let n=1;n<=pdf.numPages;n++){
    const thumb=button(rail,"pdfThumbnail","Go to page "+n,()=>{
      go(n);
      if(mobile())showRail(false);
    });
    const box=add(thumb,"span");
    thumbs.push(box);
    add(thumb,"small","",n);
    const paper=add(stack,"div","pdfPaper");
    paper.setAttribute("aria-label","Page "+n);
    pages.push(paper);
    for(const node of [box,paper]){
      node.style.aspectRatio=first.width+" / "+first.height;
      node.dataset.page=n;
    }
  }
  function centerThumb(){
    const item=thumbs[current-1].parentElement;
    const offset=item.offsetTop-rail.scrollTop;
    if(offset<0||offset+item.offsetHeight>rail.clientHeight)
      rail.scrollTop=item.offsetTop-(rail.clientHeight-item.offsetHeight)/2;
  }
  function update(n){
    thumbs[current-1].parentElement.removeAttribute("aria-current");
    current=n;
    if(document.activeElement!==input)input.value=n;
    prev.disabled=n===1;
    next.disabled=n===pdf.numPages;
    thumbs[n-1].parentElement.setAttribute("aria-current","page");
    if(!rail.hidden)centerThumb();
  }
  const barOffset=()=>parseFloat(getComputedStyle(stack).paddingTop);
  function go(n){
    if(!Number.isInteger(n)||n<1||n>pdf.numPages)n=current;
    input.value=n;
    view.scrollTop=pages[n-1].offsetTop-barOffset();
    update(n);
  }
  showRail(!mobile()&&pdf.numPages>1);
  update(1);
  const redraw=pdfSurfaces(pdf,view,pages,false,signal,search);
  pdfSurfaces(pdf,rail,thumbs,true,signal);
  function resize(request){
    mode=request;
    const anchor=pages[current-1];
    const fraction=Math.max(0,(view.scrollTop-anchor.offsetTop)/Math.max(1,anchor.offsetHeight));
    const width=(view.clientWidth-(mobile()?16:44))/first.width;
    const height=(view.clientHeight-barOffset()-12)/first.height;
    const factor=mode==="auto"?Math.min(width,1.38):mode==="width"?width:mode==="page"?Math.min(width,height):mode;
    scale=Math.min(5,Math.max(.1,factor));
    stack.style.width=Math.round(first.width*scale)+"px";
    value.textContent=Math.round(scale*100)+"%";
    less.disabled=scale<=.1;
    more.disabled=scale>=5;
    view.scrollTop=anchor.offsetTop+(fraction?Math.min(1,fraction)*anchor.offsetHeight:-barOffset());
    view.scrollLeft=(view.scrollWidth-view.clientWidth)/2;
    redraw();
  }
  resize(mode);
  const observer=new ResizeObserver(()=>resize(mode));
  observer.observe(view);
  let lastScroll=0;
  function revealTools(){root.classList.remove("reading")}
  view.onclick=revealTools;
  tools.onfocusin=revealTools;
  view.onscroll=()=>{
    if(view.scrollTop<45||view.scrollTop<lastScroll)revealTools();
    else if(view.scrollTop>lastScroll&&rail.hidden&&root.querySelector(".pdfFind").hidden)
      root.classList.add("reading");
    lastScroll=view.scrollTop;
    const mark=view.scrollTop+Math.min(view.clientHeight*.45,300,pages[current-1].offsetHeight/2);
    let n=current;
    while(n<pdf.numPages&&pages[n].offsetTop<=mark)n++;
    while(n>1&&pages[n-1].offsetTop>mark)n--;
    if(view.scrollTop>0&&view.scrollTop+view.clientHeight>=view.scrollHeight-1)n=pdf.numPages;
    if(n!==current)update(n);
  };
  signal.addEventListener("abort",()=>observer.disconnect(),{once:true});
}
