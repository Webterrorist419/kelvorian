let used=false;
export function reportUsage(event='success',{once=false}={}){
  if(typeof document==='undefined'||!document.body.dataset.tool)return;
  if(event==='success'){if(once&&used)return;used=true;}
  dispatchEvent(new CustomEvent('kelvorian:tool',{detail:{event}}));
}
