import {$,t,pageData,icon} from './lib/ui.js';
import './analytics.js';
const safeStore=(key,value)=>{try{localStorage.setItem(key,value);}catch{}};
if(pageData.root){
  const supported=new Set(pageData.languages);
  let preferred;try{preferred=localStorage.getItem('kelvorian-language');}catch{}
  const browserLanguage=(navigator.languages||[navigator.language]).map(value=>value?.toLowerCase().split('-')[0]).find(code=>supported.has(code));
  const language=supported.has(preferred)?preferred:browserLanguage;
  if(language&&language!==pageData.lang)location.replace('/'+language+'/');
}else safeStore('kelvorian-language',pageData.lang);
const themeSelect=$('#theme-select');let stored='system';try{stored=localStorage.getItem('kelvorian-theme')||'system';}catch{}
if(themeSelect)themeSelect.value=stored;
function applyTheme(value){const dark=value==='dark'||value==='system'&&matchMedia('(prefers-color-scheme: dark)').matches;document.documentElement.dataset.theme=dark?'dark':'light';const symbol=$('#theme-icon');if(symbol)symbol.innerHTML=icon(dark?'moon':'sun');document.querySelector('meta[name=theme-color]').content=dark?'#0b0b0b':'#fffaf0';}
applyTheme(stored);themeSelect?.addEventListener('change',e=>{stored=e.target.value;safeStore('kelvorian-theme',stored);applyTheme(stored);});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>stored==='system'&&applyTheme('system'));
$('#language-select')?.addEventListener('change',e=>{safeStore('kelvorian-language',e.target.value);location.href=`/${e.target.value}/${pageData.page==='home'?'':pageData.page+'/'}`;});
const search=$('#tool-search'),categoryButtons=[...document.querySelectorAll('[data-category-filter]')],cards=[...document.querySelectorAll('.catalog [data-tool]')];let category='all';
function filter(){const query=(search?.value||'').trim().toLocaleLowerCase(pageData.lang);let count=0;for(const card of cards){card.hidden=!(category==='all'||category===card.dataset.category)||!card.dataset.search.toLocaleLowerCase(pageData.lang).includes(query);if(!card.hidden)count++;}if($('#search-empty'))$('#search-empty').hidden=!!count;if($('#visible-count'))$('#visible-count').textContent=String(count);}
search?.addEventListener('input',filter);categoryButtons.forEach(btn=>btn.addEventListener('click',()=>{category=btn.dataset.categoryFilter;categoryButtons.forEach(b=>b.setAttribute('aria-pressed',String(b===btn)));filter();}));
document.addEventListener('keydown',e=>{if((e.key==='/'||e.ctrlKey&&e.key==='k')&&search&&!/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)){e.preventDefault();search.focus();}if(e.key==='Escape'&&search===document.activeElement){search.value='';filter();search.blur();}});
function connectivity(){const banner=$('#offline-banner');if(banner)banner.hidden=navigator.onLine;}
addEventListener('online',connectivity);addEventListener('offline',connectivity);connectivity();
let installPrompt;addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;document.querySelectorAll('[data-install]').forEach(b=>b.hidden=false);});document.querySelectorAll('[data-install]').forEach(btn=>btn.addEventListener('click',async()=>{if(!installPrompt)return;await installPrompt.prompt();installPrompt=null;document.querySelectorAll('[data-install]').forEach(b=>b.hidden=true);}));
if('serviceWorker'in navigator){
 let registration;
 const cacheLanguage=()=>{const worker=navigator.serviceWorker.controller||registration?.active;if(worker){document.documentElement.dataset.pwa='caching';worker.postMessage({type:'CACHE_LANGUAGE',lang:pageData.lang});}};
 navigator.serviceWorker.addEventListener('message',event=>{if(event.data?.type==='LANGUAGE_CACHED'&&event.data.lang===pageData.lang){document.documentElement.dataset.pwa=event.data.success?'ready':'cache-failed';document.documentElement.dataset.pwaVersion=event.data.version;}});
 navigator.serviceWorker.addEventListener('controllerchange',cacheLanguage);
 const cacheSite=async()=>{document.documentElement.dataset.pwa='installing';try{registration=await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready;cacheLanguage();}catch(error){document.documentElement.dataset.pwa='unavailable';document.documentElement.dataset.pwaReason=error.name;}};
 if(document.readyState==='complete')cacheSite();else addEventListener('load',cacheSite,{once:true});
}else document.documentElement.dataset.pwa='unsupported';
