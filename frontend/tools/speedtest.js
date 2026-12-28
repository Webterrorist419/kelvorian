import {$,t,esc,icon,bindForm,errorSlot,copyText,pageData} from '../lib/ui.js';
import {measure} from '../lib/speedtest.js';

const metrics=['download','upload','ping','jitter'];
const unit=key=>['ping','jitter'].includes(key)?'ms':'mbps';
const icons=['download','upload','globe','speedtest'];
export function render(l){
  const label=key=>esc(l['speedtest.'+key]);
  return `<form id="tool-form" class="tool-form speed-form">
    <span class="tiny-tag">${icon('globe')}<span id="speed-host">Kelvorian</span></span>
    <div class="speed-dial">
      <svg viewBox="0 0 280 172" aria-hidden="true">
        <path class="speed-track" d="M22 146 A120 120 0 1 1 258 146"/>
        <path class="speed-ticks" d="M35 144 A107 107 0 1 1 245 144" pathLength="120" stroke-dasharray="0.5 2.5"/>
        <path id="speed-arc" d="M22 146 A120 120 0 1 1 258 146" pathLength="100" stroke-dasharray="0 100"/>
      </svg>
      <div><span id="speed-phase" role="status">${label('download')}</span>
        <strong id="speed-live">—</strong><span id="speed-unit">${label('mbps')}</span></div>
    </div>
    <button class="button primary" type="submit">${icon('bolt')}${label('start')}</button>
    <button class="button secondary" type="button" id="speed-stop" hidden>${icon('close')}${label('stop')}</button>
    ${errorSlot()}<p class="hint">${label('traffic')}</p>
  </form>
  <section class="result-panel speed-results">
    <div class="panel-heading"><h2>${esc(l.result)}</h2><button class="button secondary" id="speed-copy" disabled type="button">${icon('copy')}${esc(l.copy)}</button></div>
    <dl class="speed-grid">${metrics.map((key,i)=>`<div id="speed-${key}"><dt>${icon(icons[i])}${label(key)}</dt><dd><strong>—</strong> ${label(unit(key))}</dd></div>`).join('')}</dl>
    <p class="hint">${label('privacy')}</p>
  </section>`;
}
export function mount(){
  const start=$('.speed-form [type=submit]'),stop=$('#speed-stop'),copy=$('#speed-copy');
  const number=new Intl.NumberFormat(pageData.lang,{maximumFractionDigits:2});
  const label=key=>t('speedtest.'+key);
  let current=null,summary='';
  $('#speed-host').textContent=location.hostname;
  function show(key,value){
    const text=value===undefined?'—':number.format(value);
    $('#speed-'+key+' strong').textContent=text;
    if(key==='jitter')return;
    $('#speed-phase').textContent=label(key);
    $('#speed-live').textContent=text;
    $('#speed-unit').textContent=label(unit(key));
    const fill=value===undefined?0:Math.min(100,25*Math.log10(1+value));
    $('#speed-arc').setAttribute('stroke-dasharray',fill+' 100');
    for(const id of metrics)$('#speed-'+id).classList.toggle('measuring',id===key&&!!current);
  }
  function reset(){
    for(const id of metrics)$('#speed-'+id+' strong').textContent='—';
    show('download');
    copy.disabled=true;
  }
  bindForm(async()=>{
    if(current)return false;
    if(!navigator.onLine)throw Error('offline');
    current=new AbortController();
    const timer=setTimeout(()=>current.abort('timeout'),45000);
    start.hidden=true;stop.hidden=false;reset();
    try{
      const result=await measure(current.signal,show);
      show('download',result.download);
      summary=[location.hostname,...metrics.map(id=>label(id)+': '+number.format(result[id])+' '+label(unit(id)))].join('\n');
      copy.disabled=false;
    }catch(error){
      reset();
      if(current.signal.reason==='cancelled')return false;
      if(current.signal.reason==='timeout')throw Error('timeout');
      throw Error(['rateLimit','timeout'].includes(error.message)?error.message:'apiError');
    }finally{
      clearTimeout(timer);
      current.abort();
      current=null;
      for(const id of metrics)$('#speed-'+id).classList.remove('measuring');
      start.hidden=false;stop.hidden=true;
    }
  });
  const cancel=()=>current?.abort('cancelled');
  stop.addEventListener('click',cancel);
  addEventListener('pagehide',cancel);
  copy.addEventListener('click',()=>copyText(summary));
}
if(typeof document!=='undefined')mount();
