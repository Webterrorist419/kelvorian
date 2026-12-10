// Only visible, active browser visits are reported. This never tracks input values or URL queries.
export function startAnalytics(){
 if(navigator.webdriver||navigator.doNotTrack==='1'||navigator.globalPrivacyControl||location.pathname.startsWith('/admin'))return;
 let referrer='';try{referrer=new URL(document.referrer).origin;}catch{}
 const rawCampaign=new URLSearchParams(location.search).get('utm_source')||'',campaign=/^[\p{L}\p{N}_. -]{1,60}$/u.test(rawCampaign)?rawCampaign:'';
 let session;try{session=sessionStorage.getItem('kelvorian-visit-session');if(!session){session=crypto.randomUUID().replaceAll('-','');sessionStorage.setItem('kelvorian-visit-session',session);}}catch{return;}
 let interacted=false,visibleMs=0,last=performance.now(),token='',pending=false,done=false,attempts=0,confirmed=false,sending=false;
 const events=[],tool=document.body.dataset.tool;
 async function flush(){
  if(!confirmed||sending||!events.length||!navigator.onLine)return;sending=true;
  try{while(events.length){const event=events[0];const response=await fetch('/api/analytics/event',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,event:event.event,tool,id:event.id}),signal:AbortSignal.timeout(8000)});if(!response.ok)break;events.shift();}}
  catch{}finally{sending=false;}
 }
 function usage(event){if(!tool||!['success','error'].includes(event.detail?.event)||events.length>=64)return;events.push({event:event.detail.event,id:crypto.randomUUID().replaceAll('-','')});flush();}
 addEventListener('kelvorian:tool',usage);
 const stop=()=>{clearInterval(timer);for(const event of ['pointerdown','keydown','touchstart','scroll'])removeEventListener(event,activity);document.removeEventListener('visibilitychange',visibility);};
 const visible=()=>document.visibilityState==='visible'&&!document.prerendering;
 let wasVisible=visible();
 const clock=()=>{const now=performance.now();if(wasVisible)visibleMs+=now-last;last=now;wasVisible=visible();};
 async function tick(){
  clock();if(done||pending||!visible()||!interacted||!navigator.onLine)return;
  pending=true;
  try{
   if(!token){
    if(attempts++>=3){done=true;stop();return;}
    const response=await fetch('/api/analytics/challenge',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({path:location.pathname,session,referrer,campaign,automated:!!navigator.webdriver})});
    if(response.status!==200){done=true;stop();return;}
    token=(await response.json()).token;visibleMs=0;last=performance.now();
   }else if(visibleMs>=3000){
    const response=await fetch('/api/analytics/confirm',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,active:true})});
    if(response.ok&&(await response.json()).accepted){done=true;confirmed=true;stop();flush();}else{token='';visibleMs=0;}
   }
  }catch{token='';}finally{pending=false;}
 }
 function activity(event){if(event.isTrusted){interacted=true;tick();}}
 function visibility(){clock();tick();}
 for(const event of ['pointerdown','keydown','touchstart','scroll'])addEventListener(event,activity,{passive:true});
 document.addEventListener('visibilitychange',visibility);
 const timer=setInterval(tick,1000);
 addEventListener('pagehide',()=>{stop();removeEventListener('kelvorian:tool',usage);},{once:true});
}
if(typeof document!=='undefined')startAnalytics();
