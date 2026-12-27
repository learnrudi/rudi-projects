// Match text across PDF runs, retaining offsets for the selectable text layer.
function pdfSearch(pdf,tools,root,go,signal){
  const toggle=previewButton(tools,"find","Find in PDF",()=>show(bar.hidden));
  const bar=add(root,"div","pdfFind");
  bar.hidden=true;
  const input=add(bar,"input");
  input.placeholder="Find in PDF";
  input.setAttribute("aria-label",input.placeholder);
  input.maxLength=128;
  const count=add(bar,"span");
  count.setAttribute("role","status");
  const back=previewButton(bar,"up","Previous match",()=>step(-1));
  const next=previewButton(bar,"down","Next match",()=>step(1));
  previewButton(bar,"close","Close search",()=>show(false));
  let hits=[],selected=-1,serial=0,timer,reveal=false;
  function paint(number,layer){
    for(const mark of layer.querySelectorAll("mark"))mark.replaceWith(mark.textContent);
    const target=hits[selected];
    if(!target||target.number!==number)return;
    let offset=0;
    for(const span of layer.querySelectorAll("span")){
      const text=span.textContent;
      const start=Math.max(0,target.start-offset);
      const end=Math.min(text.length,target.end-offset);
      offset+=text.length;
      if(end<=start)continue;
      span.textContent=text.slice(0,start);
      const mark=add(span,"mark","",text.slice(start,end));
      span.append(text.slice(end));
      if(reveal){
        mark.scrollIntoView({block:"center",inline:"nearest"});
        reveal=false;
      }
    }
  }
  function refresh(){
    for(const layer of root.querySelectorAll(".pdfText"))paint(Number(layer.parentElement.dataset.page),layer);
    back.disabled=next.disabled=!hits.length;
  }
  function step(delta){
    if(!hits.length)return;
    selected=(selected+delta+hits.length)%hits.length;
    count.textContent=(selected+1)+" / "+hits.length;
    reveal=true;
    go(hits[selected].number);
    refresh();
  }
  async function find(term,run){
    const matches=[];
    for(let number=1;number<=pdf.numPages;number++){
      if(run!==serial||signal.aborted)return;
      const page=await pdf.getPage(number);
      const content=await page.getTextContent();
      let text="",start=0;
      const offsets=[];
      for(const item of content.items){
        for(const char of item.str){
          if(!/\s/.test(char)){
            const lower=char.toLowerCase();
            text+=lower;
            for(let i=0;i<lower.length;i++)offsets.push(start);
          }
          start+=char.length;
        }
      }
      for(let i=text.indexOf(term);i!==-1&&matches.length<5000;i=text.indexOf(term,i+term.length))
        matches.push({number,start:offsets[i],end:offsets[i+term.length-1]+1});
      if(matches.length===5000)break;
    }
    if(run!==serial||signal.aborted)return;
    hits=matches;
    if(hits.length)step(1);
    else count.textContent="No matches";
  }
  input.oninput=()=>{
    const run=++serial;
    clearTimeout(timer);
    hits=[];
    selected=-1;
    refresh();
    const term=input.value.toLowerCase().replace(/\s/g,"");
    count.textContent=term?"Searching…":"";
    if(term)timer=setTimeout(()=>find(term,run).catch(()=>{
      if(run===serial&&!signal.aborted)count.textContent="Unavailable";
    }),180);
  };
  function show(visible){
    if(visible)root.classList.remove("reading");
    bar.hidden=!visible;
    toggle.setAttribute("aria-pressed",String(visible));
    if(visible)input.focus();
    else{
      input.value="";
      input.oninput();
      toggle.focus();
    }
  }
  root.closest("dialog").addEventListener("keydown",event=>{
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="f"){
      event.preventDefault();
      show(true);
    }else if(event.key==="Escape"&&!bar.hidden){
      event.preventDefault();
      show(false);
    }else if(event.target===input&&event.key==="Enter")step(event.shiftKey?-1:1);
  },{signal});
  signal.addEventListener("abort",()=>clearTimeout(timer),{once:true});
  return {paint};
}
