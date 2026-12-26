// Both markers live outside D1. A restored database can never release itself.
// A bucket without either marker predates its first supervised recovery.
export const holdKey="recovery/v1/current";
export const readyKey="recovery/v1/verified";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export async function servingEpoch(files){
  const [ready,current]=await Promise.all([files.get(readyKey),files.get(holdKey)]);
  if(ready===null&&current===null)return null;
  if(ready?.size===36&&current?.size===36){
    const id=await current.text();
    if(uuid.test(id)&&await ready.text()===id)return id;
  }
  throw Error("Recovery incomplete");
}

// Suppress an in-flight result even if an entire recovery finished during the read.
export async function whileAvailable(env,work){
  const epoch=await servingEpoch(env.FILES);
  const result=await work();
  if(await servingEpoch(env.FILES)!==epoch)throw Error("Recovery epoch changed");
  return result;
}
