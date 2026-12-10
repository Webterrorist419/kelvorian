import {escapeHTML} from './json.js';
import {icon} from '../components/icons.js';
import {reportUsage} from './usage.js';
export {escapeHTML as esc,icon};
export const pageData=typeof document==='undefined'?{}:JSON.parse(document.getElementById('page-data')?.textContent||'{}');
export const t=k=>pageData.locale?.[k]||k;
export const $=(selector,root=document)=>root.querySelector(selector);
export function field(label,content,cls=''){return `<label class="field ${cls}"><span>${escapeHTML(label)}</span>${content}</label>`;}
export function input(name,value='',type='text',extra=''){return `<input name="${name}" type="${type}" value="${escapeHTML(value)}" ${extra}>`;}
export function select(name,options,value){return `<select name="${name}">${options.map(([v,label])=>`<option value="${v}"${String(value)===String(v)?' selected':''}>${escapeHTML(label)}</option>`).join('')}</select>`;}
export function check(name,label,checked=true){return `<label class="check"><input type="checkbox" name="${name}"${checked?' checked':''}><span>${escapeHTML(label)}</span></label>`;}
export function buttons(label){return `<button class="button primary" type="submit">${icon('bolt')}${escapeHTML(label)}</button>`;}
export function errorSlot(){return '<p id="form-error" class="form-error" role="alert" hidden></p>';}
export function status(text,error=false){const el=$('#form-error');if(!el)return;el.hidden=!text;el.classList.toggle('success',!error);el.textContent=text;}
export function fail(key){throw new Error(key);}
export function integer(data,key,{min=1,max=Number.MAX_SAFE_INTEGER}={}){const raw=String(data.get(key)||'');if(!/^-?\d+$/.test(raw))fail('invalidInput');const n=Number(raw);if(!Number.isSafeInteger(n)||n<min||n>max)fail('invalidInput');return n;}
export function bindForm(handler,{auto=false}={}){
  const form=$('#tool-form');
  const run=async event=>{event?.preventDefault();status('');const btn=$('button[type=submit]',form);if(btn)btn.disabled=true;form.setAttribute('aria-busy','true');try{const result=await handler(new FormData(form),form);if(event&&result!==false)reportUsage();}catch(e){if(event&&!['cancelled','invalidInput','required','invalidDomain','invalidIP','rangeError','uniqueError','emptyChars','qrTooLong'].includes(e.message))reportUsage('error');status(t(e.message in pageData.locale?e.message:('x.'+e.message) in pageData.locale?'x.'+e.message:'invalidInput'),true);}finally{if(btn)btn.disabled=false;form.removeAttribute('aria-busy');}};
  form.addEventListener('submit',run);if(auto)run();return run;
}
export async function copyText(value){try{await navigator.clipboard.writeText(String(value));if(String(value))reportUsage('success',{once:true});toast(t('copied'));}catch{toast(t('copyFailed'));}}
export function toast(message){const el=$('#toast');el.textContent=message;el.classList.add('visible');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove('visible'),3200);}
export function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();reportUsage('success',{once:true});setTimeout(()=>URL.revokeObjectURL(url),2000);}
export function copyButton(){return `<button type="button" class="button secondary" id="copy-result">${icon('copy')}${escapeHTML(t('copy'))}</button>`;}
export function resultPanel(content,actions=''){return `<section class="result-panel" aria-labelledby="result-title"><div class="panel-heading"><h2 id="result-title">${escapeHTML(t('result'))}</h2>${actions}</div>${content}</section>`;}
export function rowsHTML(rows){return `<dl class="result-list">${rows.map(([k,v])=>`<div><dt>${escapeHTML(k)}</dt><dd>${escapeHTML(v??'—')}</dd></div>`).join('')}</dl>`;}
export async function api(endpoint,params={}){
  if(!navigator.onLine)fail('offline');
  let response;try{response=await fetch(`/api/${endpoint}?${new URLSearchParams(params)}`,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(16000)});}catch(e){fail(e.name==='TimeoutError'?'timeout':'apiError');}
  const json=await response.json().catch(()=>({}));if(!response.ok)fail(json.error||'apiError');return json;
}
