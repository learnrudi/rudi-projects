// Read only the text-bearing OOXML parts. Links, embedded objects, macros and
// styles never enter the page. Bound both the number of parts and actual inflate.
async function officePreview(bytes,kind){
  const input=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u16=i=>input.getUint16(i,true),u32=i=>input.getUint32(i,true);
  const fail=()=>{throw Error("Cannot read the Office text")};
  const decoder=new TextDecoder("utf-8",{fatal:true});
  const select={
    docx:/^word\/document\.xml$/,
    pptx:/^ppt\/slides\/slide\d+\.xml$/,
    xlsx:/^xl\/(?:sharedStrings|worksheets\/sheet\d+)\.xml$/
  };
  let end=bytes.length-22;
  while(end>=Math.max(0,bytes.length-65557)&&u32(end)!==0x06054b50)end--;
  if(end<0||u32(end)!==0x06054b50||u16(end+10)>4096)fail();
  const parts=new Map();
  let budget=6*1024*1024,compressed=bytes.length;
  for(let i=0,at=u32(end+16);i<u16(end+10);i++){
    if(u32(at)!==0x02014b50)fail();
    const next=at+46+u16(at+28)+u16(at+30)+u16(at+32);
    const name=decoder.decode(bytes.subarray(at+46,at+46+u16(at+28)));
    if(select[kind].test(name)){
      const offset=u32(at+42),size=u32(at+24),method=u16(at+10);
      if(parts.size>=128||size>budget||parts.has(name)||u16(at+8)&1||u32(offset)!==0x04034b50)fail();
      const start=offset+30+u16(offset+26)+u16(offset+28);
      const data=bytes.subarray(start,start+u32(at+20));
      if(data.length!==u32(at+20)||![0,8].includes(method))fail();
      budget-=size;
      if((compressed-=data.length)<0)fail();
      parts.set(name,{size,method,data});
    }
    at=next;
  }
  async function xml(part){
    const {size,method,data}=part;
    let raw=data;
    if(method===8){
      const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      const reader=stream.getReader();
      raw=new Uint8Array(size);
      let used=0;
      for(;;){
        const {value,done}=await reader.read();
        if(done)break;
        if(used+value.length>size){await reader.cancel();fail()}
        raw.set(value,used);
        used+=value.length;
      }
      if(used!==size)fail();
    }
    if(raw.length!==size)fail();
    const source=decoder.decode(raw);
    if(/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source))fail();
    const doc=new DOMParser().parseFromString(source,"application/xml");
    if(doc.querySelector("parsererror"))fail();
    return doc;
  }
  const elements=(parent,name)=>Array.from(parent.getElementsByTagNameNS("*",name));
  const words=node=>elements(node,"t").map(t=>{
    if(t.childElementCount)fail();
    return t.textContent;
  }).join("");
  const strings=parts.get("xl/sharedStrings.xml");
  const dictionary=strings?elements(await xml(strings),"si").map(words):[];
  parts.delete("xl/sharedStrings.xml");
  const lines=[];
  let room=1024*1024;
  const line=value=>{
    if((room-=value.length+1)<0)fail();
    lines.push(value);
  };
  for(const name of [...parts.keys()].sort((a,b)=>a.localeCompare(b,"en",{numeric:true}))){
    const doc=await xml(parts.get(name));
    if(kind==="xlsx"){
      line("Sheet "+name.match(/\d+/)[0]);
      for(const row of elements(doc,"row")){
        const cells=[];
        let width=0;
        for(const cell of elements(row,"c")){
          const value=elements(cell,"v")[0]?.textContent??words(cell);
          const text=cell.getAttribute("t")==="s"?dictionary[Number(value)]??"":value;
          if((width+=text.length+1)>room)fail();
          const ref=cell.getAttribute("r");
          cells.push(ref?ref+"  "+text:text);
        }
        line(cells.join("\t"));
      }
    }else{
      if(kind==="pptx")line("Slide "+name.match(/\d+/)[0]);
      for(const paragraph of elements(doc,"p"))line(words(paragraph));
    }
    line("");
  }
  const result=lines.join("\n").trim();
  if(!result)fail();
  return result;
}
