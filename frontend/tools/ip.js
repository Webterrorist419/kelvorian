import {errorSlot,$,t,bindForm,copyText,esc,icon,api} from '../lib/ui.js';
import {normalizeAddress,probeAddress} from '../lib/ip.js';
import {reportUsage} from '../lib/usage.js';
export function render(l){return `<form id="tool-form" class="tool-form ip-form" novalidate>
  <div class="ip-illustration">${icon('globe')}</div><h2>${esc(l.publicIP)}</h2>
  <output id="ip-address" class="ip-address" aria-live="polite">—</output><span id="ip-version" class="tiny-tag">IP</span>
  <div class="button-row"><button type="submit" class="button secondary">${icon('refresh')}${esc(l.refresh)}</button><button type="button" id="copy-result" class="button primary" disabled>${icon('copy')}${esc(l.copy)}</button></div>
  ${errorSlot()}<p class="hint">${esc(l.ipNote)}</p>
  <section class="ip-families" aria-label="IPv4 / IPv6">
    ${[4,6].map(version=>`<div class="ip-family"><span class="tiny-tag">IPv${version}</span><output id="ip-${version}" class="ip-family-address" aria-live="polite">${esc(l.ipNotChecked)}</output><button type="button" class="icon-button" id="copy-ip-${version}" aria-label="${esc(l.copy)} IPv${version}" disabled>${icon('copy')}</button></div>`).join('')}
    <button id="check-ip-families" type="button" class="button secondary">${icon('globe')}${esc(l.ipCheckBoth)}</button>
    <p class="hint">${esc(l.ipProbeNote)}</p>
  </section></form>`;}
export function mount(){
  let address='',connectionVersion=0,probing=false;const addresses={4:'',6:''},probe=$('#check-ip-families');
  function show(version,value,label){addresses[version]=value;$('#ip-'+version).textContent=value||label;$('#copy-ip-'+version).disabled=!value;}
  bindForm(async()=>{
    if(probing)return;probe.disabled=true;
    try{
      const result=await api('ip'),parsed=normalizeAddress(result.ip,result.version);address=parsed.ip;connectionVersion=parsed.version;
      $('#ip-address').textContent=address;$('#ip-version').textContent='IPv'+parsed.version;$('#copy-result').disabled=false;
      for(const version of [4,6])show(version,version===parsed.version?address:'',t('ipNotChecked'));
    }finally{probe.disabled=false;}
  },{auto:true});
  $('#copy-result').addEventListener('click',()=>copyText(address));
  for(const version of [4,6])$('#copy-ip-'+version).addEventListener('click',()=>copyText(addresses[version]));
  probe.addEventListener('click',async()=>{
    probing=true;probe.disabled=true;const refresh=$('button[type=submit]');refresh.disabled=true;
    try{
      await Promise.all([4,6].map(async version=>{
        show(version,'',t('working'));
        try{const result=await probeAddress(version);show(version,result.ip);}catch{show(version,version===connectionVersion?address:'',t('ipUnavailable'));}
      }));
      if(Object.values(addresses).some(Boolean))reportUsage();
    }finally{probing=false;probe.disabled=false;refresh.disabled=false;}
  });
}
if(typeof document!=='undefined')mount();
