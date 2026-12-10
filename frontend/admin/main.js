import {escapeHTML as esc} from '../lib/json.js';
const $=selector=>document.querySelector(selector);
const positions={header:'Под шапкой',categories:'Под каталогом',results:'Под инструментом',sidebar:'Рядом со справкой',footer:'Перед подвалом'};
let messageTimer;
let csrf='',config={revision:0,enabled:false,ads:[]},editing='',image='',busy=false,dirty=false;
const form=$('#ad-form');
let stored='system';try{stored=localStorage.getItem('kelvorian-theme')||'system';}catch{}
$('#admin-theme').value=stored;
function theme(){document.documentElement.dataset.theme=stored==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):stored;}
theme();$('#admin-theme').addEventListener('change',e=>{stored=e.target.value;try{localStorage.setItem('kelvorian-theme',stored);}catch{}theme();});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>stored==='system'&&theme());
function message(text,error=false){clearTimeout(messageTimer);const el=$('#admin-message');el.textContent=text;el.hidden=!text;el.classList.toggle('is-error',error);if(text&&!error)messageTimer=setTimeout(()=>{el.hidden=true;},10000);}
async function api(url,options={}){
 const response=await fetch(url,{credentials:'same-origin',...options,headers:{...(options.body&&typeof options.body==='string'?{'Content-Type':'application/json'}:{}),...(csrf?{'X-CSRF-Token':csrf}:{}),...options.headers}});
 const data=await response.json().catch(()=>({error:'Не удалось прочитать ответ сервера.'}));
 if(!response.ok){if(response.status===401&&document.body.dataset.adminPage!=='login'){location.replace('/admin/login/');throw Error('Сессия завершена. Войдите снова.');}throw Error(data.error||'Не удалось выполнить действие.');}return data;
}
async function run(action){if(busy)return;busy=true;message('');document.querySelectorAll('button').forEach(button=>button.disabled=true);if($('#ad-fields'))$('#ad-fields').inert=true;
 try{await action();}catch(error){message(error.message,true);}finally{busy=false;document.querySelectorAll('button').forEach(button=>button.disabled=false);if($('#ad-fields'))$('#ad-fields').inert=false;}}
if($('#login-form')){
 $('#show-password').addEventListener('click',()=>{const input=$('#admin-password'),show=input.type==='password';input.type=show?'text':'password';$('#show-password').textContent=show?'Скрыть':'Показать';$('#show-password').setAttribute('aria-label',show?'Скрыть пароль':'Показать пароль');});
 $('#login-form').addEventListener('submit',e=>{e.preventDefault();const data=new FormData(e.target);run(async()=>{await api('/api/admin/login',{method:'POST',body:JSON.stringify(Object.fromEntries(data))});location.replace('/admin/');});});
}else{
 async function loadAnalytics(){const data=await api('/api/admin/analytics?days='+$('#analytics-period').value);for(const key of ['tools','combinations','browsers','devices','countries']){const rows=(data[key]||[]).map(item=>key==='tools'?`${esc(item.name)} · ${item.uses} успехов / ${item.visits} посещений / ${item.errors} ошибок`:key==='combinations'?`${esc(item.names.join(', '))} · ${item.visits}`:`${esc(item.name)} · ${item.visits}`);$('#analytics-'+key).innerHTML=rows.map(text=>'<li>'+text+'</li>').join('')||'<li>Пока нет данных</li>';}$('#analytics-visits').textContent=String(data.visits);$('#analytics-views').textContent=String(data.pageviews);$('#analytics-pages').innerHTML=data.pages.length?data.pages.map(item=>`<li>${esc(item.path)} · ${item.views}</li>`).join(''):'<li>Пока нет данных</li>';$('#analytics-sources').innerHTML=data.sources.length?data.sources.map(item=>`<li>${esc(item.source)} · ${item.visits}</li>`).join(''):'<li>Пока нет данных</li>';}
 $('#analytics-period').addEventListener('change',()=>run(loadAnalytics));
 function preview(){const values=new FormData(form);$('#preview-title').textContent=values.get('title')||'Заголовок объявления';$('#preview-text').textContent=values.get('text')||'';$('#preview-text').hidden=!values.get('text');$('#preview-url').textContent=values.get('url')||'';$('#preview-image').hidden=!image;if(image)$('#preview-image').src=image;else $('#preview-image').removeAttribute('src');$('#remove-banner').hidden=!image;}
 function reset(ad=null){form.reset();editing=ad?.id||'';image=ad?.image||'';if(ad){for(const key of ['title','text','url','position'])form.elements[key].value=ad[key];form.elements.enabled.checked=ad.enabled;}$('#editor-title').textContent=ad?'Редактировать объявление':'Новое объявление';$('#save-ad').lastChild.textContent=ad?'Сохранить изменения':'Сохранить объявление';$('#cancel-edit').textContent=ad?'Отменить редактирование':'Очистить';dirty=false;preview();}
 function mayReset(){return !dirty||confirm('Есть несохранённые изменения. Закрыть их?');}
 function render(){
  $('#global-state').textContent=config.enabled?'Реклама показывается на сайте':'Показ рекламы выключен';$('#toggle-global').textContent=config.enabled?'Выключить показ рекламы':'Включить показ рекламы';$('#ads-count').textContent=String(config.ads.length);$('#ads-summary').textContent=`Включено объявлений: ${config.ads.filter(ad=>ad.enabled).length} из ${config.ads.length}. Изменения применяются без пересборки сайта.`;
  $('#ads-list').innerHTML=config.ads.length?config.ads.map(ad=>`<article class="admin-ad" data-id="${ad.id}">${ad.image?`<img class="admin-ad-thumb" src="${esc(ad.image)}" alt="">`:''}<div class="admin-ad-content"><span class="tiny-tag">${positions[ad.position]} · ${ad.enabled?'Включено':'Выключено'}</span><h3>${esc(ad.title)}</h3>${ad.text?`<p>${esc(ad.text)}</p>`:''}<a class="hint" href="${esc(ad.url)}" rel="noopener noreferrer" target="_blank">${esc(ad.url)}</a><div class="button-row"><button class="text-button" type="button" data-action="edit">Изменить</button><button class="text-button" type="button" data-action="toggle">${ad.enabled?'Выключить':'Включить'}</button><button class="text-button" type="button" data-action="delete">Удалить</button></div></div></article>`).join(''):'<div class="admin-empty"><p>Пока нет объявлений</p><span class="hint">Заполните форму, добавьте баннер или текст и сохраните первое объявление.</span></div>';
 }
 async function save(next){config=await api('/api/admin/ads',{method:'PUT',body:JSON.stringify(next)});render();}
 form.addEventListener('input',()=>{dirty=true;preview();});
 $('#new-ad').addEventListener('click',()=>{if(mayReset()){reset();form.elements.title.focus();}});
 $('#cancel-edit').addEventListener('click',()=>{if(mayReset())reset();});
 $('#remove-banner').addEventListener('click',()=>{image='';$('#banner-file').value='';dirty=true;preview();});
 $('#banner-file').addEventListener('change',e=>{const file=e.target.files[0];if(!file)return;run(async()=>{if(file.size>8*1024*1024)throw Error('Размер баннера должен быть не больше 8 МБ.');const result=await api('/api/admin/upload',{method:'POST',headers:{'Content-Type':file.type},body:file});image=result.url;dirty=true;preview();message('Баннер загружен. Сохраните объявление, чтобы разместить его.');});});
 form.addEventListener('submit',e=>{e.preventDefault();run(async()=>{const data=new FormData(form),id=editing||crypto.randomUUID().replaceAll('-',''),ad={id,title:data.get('title').trim(),text:data.get('text').trim(),url:data.get('url').trim(),position:data.get('position'),enabled:data.has('enabled'),image};const next=structuredClone(config),index=next.ads.findIndex(item=>item.id===id);if(index===-1)next.ads.push(ad);else next.ads[index]=ad;await save(next);reset();message(config.enabled?'Объявление сохранено. Оно появится в выбранном месте, если включено.':'Объявление сохранено. Для показа включите рекламу вверху страницы.');});});
 $('#toggle-global').addEventListener('click',()=>run(async()=>{await save({...config,enabled:!config.enabled});message(config.enabled?'Показ рекламы включён.':'Показ рекламы выключен.');}));
 $('#ads-list').addEventListener('click',e=>{const button=e.target.closest('[data-action]');if(!button)return;const id=button.closest('[data-id]').dataset.id,ad=config.ads.find(item=>item.id===id);if(!ad)return;
  if(button.dataset.action==='edit'){if(mayReset()){reset(ad);form.scrollIntoView({behavior:'smooth',block:'start'});form.elements.title.focus({preventScroll:true});}return;}
  if(button.dataset.action==='delete'&&!confirm(`Удалить объявление «${ad.title}»?`))return;
  run(async()=>{const next=structuredClone(config);if(button.dataset.action==='toggle')next.ads.find(item=>item.id===id).enabled=!ad.enabled;else next.ads=next.ads.filter(item=>item.id!==id);await save(next);if(editing===id)reset();message(button.dataset.action==='delete'?'Объявление удалено.':'Показ объявления изменён.');});
 });
 $('#logout').addEventListener('click',()=>{if(mayReset())run(async()=>{await api('/api/admin/logout',{method:'POST'});dirty=false;location.replace('/admin/login/');});});
 addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue='';}});
 run(async()=>{const session=await api('/api/admin/session');csrf=session.csrf;config=await api('/api/admin/ads');render();reset();await loadAnalytics();});
}
