import {$,t,esc,icon,errorSlot,bindForm,copyText,download,rowsHTML,pageData,status} from '../lib/ui.js';
import {specs} from './specs.js';
import {pageRange,writeCSV} from './data.js';
const label=(l,key)=>l['x.'+key]||l[key]||key;
function field(l,f){
  const id=f.name==='text'?'extra-input-text':'extra-'+f.name,title=label(l,f.label)+(f.unit?' · '+f.unit:'');let control;
  if(f.type==='check')return `<label class="check"><input id="${id}" name="${f.name}" type="checkbox"${f.value?' checked':''}><span>${esc(title)}</span></label>`;
  if(f.type==='textarea')control=`<textarea id="${id}" name="${f.name}" rows="5" spellcheck="false" maxlength="5242880">${esc(f.value)}</textarea>`;
  else if(f.type==='select'||f.type==='multiple')control=`<select id="${id}" name="${f.name}"${f.type==='multiple'?' multiple size="5"':''}>${f.options.map(([v,key])=>`<option value="${esc(v)}"${(Array.isArray(f.value)?f.value.includes(v):f.value===v)?' selected':''}>${esc(key.startsWith('=')?key.slice(1):label(l,key))}</option>`).join('')}</select>`;
  else if(f.type==='file')control=`<input id="${id}" name="${f.name}" type="file" accept="${esc(f.accept)}"${f.multiple?' multiple':''}>`;
  else control=`<input id="${id}" name="${f.name}" type="${f.type}" value="${esc(f.value)}"${f.type==='number'?' step="any"':''} autocomplete="off" spellcheck="false">`;
  return `<label class="field extra-field${f.type==='textarea'||f.type==='file'?' extra-wide':''}" for="${id}"><span>${esc(title)}</span>${control}</label>`;
}
function privacyHint(l,spec){
  if(spec.kind==='mx')return label(l,'mxNote');
  if(['image','segment','ocr'].includes(spec.kind))return l.uploadPrivacy;
  if(spec.kind==='pdf')return l.pdfPrivacy;
  if(spec.kind==='calculate')return l.calculationPrivacy;
  return spec.fields.some(f=>f.type==='file')?l.filePrivacy:l.inputPrivacy;
}
export function renderExtra(l,id){
  const spec=specs[id];return `<form id="tool-form" class="tool-form extra-form" novalidate><p class="hint">${esc(label(l,spec.note))}</p><div class="extra-fields">${spec.fields.map(f=>field(l,f)).join('')}</div>${id==='pdf-sign'?`<div class="signature-pad"><p>${esc(label(l,'drawSignature'))}</p><canvas id="signature-pad" width="520" height="180" aria-label="${esc(label(l,'drawSignature'))}" tabindex="0"></canvas><button id="clear-signature" type="button" class="button secondary">${esc(label(l,'clearSignature'))}</button></div>`:''}<div id="source-preview" class="source-preview" hidden><p class="hint">${esc(label(l,'preview'))}</p><canvas id="selection-canvas" aria-label="${esc(label(l,'preview'))}"></canvas></div><div id="pdf-thumbnails" class="pdf-thumbnails"></div><div class="button-row"><button class="button primary" type="submit">${icon('bolt')}${esc(label(l,'process'))}</button><button class="button secondary" id="cancel-processing" type="button" disabled>${esc(label(l,'cancel'))}</button></div><progress id="extra-progress" value="0" max="1" hidden></progress>${errorSlot()}<p class="privacy-hint">${icon(spec.kind==='mx'?'globe':'lock')}${esc(privacyHint(l,spec))}</p></form><section class="result-panel extra-result"><div class="panel-heading"><h2>${esc(l.result)}</h2></div><div id="extra-rows" aria-live="polite"></div><textarea id="extra-text" rows="10" readonly spellcheck="false" aria-label="${esc(l.result)}"></textarea><div id="extra-preview" class="extra-preview" hidden></div><div id="csv-table" class="csv-table"></div><div class="button-row"><button id="extra-copy" class="button secondary" type="button" disabled>${icon('copy')}${esc(l.copy)}</button><button id="extra-download" class="button primary" type="button" disabled>${icon('download')}${esc(l.download)}</button></div></section>`;
}
export function mountExtra(id){
  const spec=specs[id],form=$('#tool-form'),runtime=pageData.runtime;let worker=null,serial=0,resultText='',resultBlob=null,objectURL='',table=null,pdfDocument=null,original=null,signatureDrawn=false,busy=false;
  const tasks=new Map();
  function stopWorker(){worker?.terminate();worker=null;for(const task of tasks.values())task.reject(Error('cancelled'));tasks.clear();}
  function task(tool,data){
    if(typeof Worker==='undefined')return Promise.reject(Error('unsupported'));
    worker??=new Worker(pageData.workers.extended,{type:'module'});
    worker.onmessage=({data})=>{const item=tasks.get(data.id);if(!item)return;if('progress'in data){$('#extra-progress').value=data.progress;return;}tasks.delete(data.id);data.error?item.reject(Error(data.error)):item.resolve(data.result);};
    worker.onerror=()=>{worker.terminate();worker=null;for(const item of tasks.values())item.reject(Error('unsupported'));tasks.clear();};
    const token=++serial;return new Promise((resolve,reject)=>{tasks.set(token,{resolve,reject});worker.postMessage({id:token,tool,data:{...data,runtime}});});
  }
  function setBusy(value){busy=value;$('#cancel-processing').disabled=!value;$('#extra-progress').hidden=!value;$('#extra-progress').value=0;for(const field of spec.fields)form.elements[field.name].disabled=value;}
  $('#cancel-processing').addEventListener('click',()=>{stopWorker();ocrWorker?.terminate();ocrWorker=null;cancelled=true;});
  function display(result){
    if(objectURL){URL.revokeObjectURL(objectURL);objectURL='';}resultBlob=result.blob||null;
    const rows=(result.rows||[]).map(row=>[row.raw?row.key:t(row.key),row.date?new Intl.DateTimeFormat(pageData.lang,{timeZone:form.elements.timezone?.value||'UTC',dateStyle:'medium',timeStyle:'long'}).format(new Date(row.value)):typeof row.value==='number'?new Intl.NumberFormat(pageData.lang,{maximumFractionDigits:8}).format(row.value):String(row.value),row.unit||'']);
    resultText=[result.text||'',...rows.map(([key,value,unit])=>key+': '+value+(unit?' '+unit:''))].filter(Boolean).join('\n');
    $('#extra-text').value=resultText;$('#extra-text').hidden=!resultText;$('#extra-rows').innerHTML=rowsHTML(rows.map(([key,value,unit])=>[key,value+(unit?' '+unit:'')]));
    const preview=$('#extra-preview');preview.replaceChildren();preview.hidden=true;
    if(result.preview instanceof Blob){objectURL=URL.createObjectURL(result.preview);const image=new Image();image.src=objectURL;image.alt=t('preview');preview.append(image);preview.hidden=false;}
    if(result.html){import('./sanitize.js').then(({markdownHTML})=>{preview.innerHTML=markdownHTML(result.html);for(const a of preview.querySelectorAll('a')){a.rel='noopener noreferrer';a.target='_blank';}preview.hidden=false;});}
    if(result.preview&&!result.blob){for(const key of ['background','boxShadow','textShadow'])if(result.preview[key]){const sample=document.createElement('div');sample.className='css-sample';sample.textContent='Kelvorian';sample.style[key]=result.preview[key];preview.append(sample);preview.hidden=false;}}
    if(result.social){const card=document.createElement('article');card.className='social-preview';for(const value of [result.social.host,result.social.title,result.social.description]){const p=document.createElement('p');p.textContent=value;card.append(p);}preview.append(card);preview.hidden=false;}
    $('#extra-copy').disabled=!resultText;$('#extra-download').disabled=!resultBlob&&!resultText;
    if(result.warning)status(t('x.'+result.warning),true);
    if(result.table){table=result.table;renderTable();}
    if(!resultBlob&&!resultText&&!result.html&&!result.table)status(t('x.noMatches'));
  }
  function renderTable(){
    const container=$('#csv-table');container.innerHTML=`<div class="table-scroll"><table><tbody>${table.map((row,i)=>`<tr>${row.map((value,j)=>`<td><input value="${esc(value)}" data-row="${i}" data-column="${j}" aria-label="${esc(t('x.column'))} ${j+1}, ${i+1}"></td>`).join('')}<td><button type="button" class="text-button" data-delete-row="${i}">${esc(t('x.deleteRow'))}</button></td></tr>`).join('')}</tbody></table></div><div class="button-row"><button class="button secondary" type="button" id="add-row">${esc(t('x.addRow'))}</button><button class="button secondary" type="button" id="add-column">${esc(t('x.addColumn'))}</button></div>`;
    container.querySelector('#add-row').onclick=()=>{if(table.length>=500)return status(t('x.resourceLimit'),true);table.push(Array(table[0]?.length||1).fill(''));renderTable();};
    container.querySelector('#add-column').onclick=()=>{if((table[0]?.length||0)>=50)return status(t('x.resourceLimit'),true);if(!table.length)table=[[]];table.forEach(row=>row.push(''));renderTable();};
    $('#extra-copy').disabled=false;$('#extra-download').disabled=false;
  }
  $('#csv-table').addEventListener('input',event=>{if(event.target.dataset.row!==undefined)table[Number(event.target.dataset.row)][Number(event.target.dataset.column)]=event.target.value;});
  $('#csv-table').addEventListener('click',event=>{const button=event.target.closest('[data-delete-row]');if(button){table.splice(Number(button.dataset.deleteRow),1);renderTable();}});
  const exportText=()=>table?writeCSV(table,form.elements.delimiter.value,form.elements.safeCSV.checked):resultText;
  $('#extra-copy').addEventListener('click',()=>copyText(exportText()));
  $('#extra-download').addEventListener('click',()=>{const blob=table?new Blob([exportText()],{type:'text/csv;charset=utf-8'}):resultBlob||new Blob([resultText],{type:'text/plain;charset=utf-8'});const extension=resultBlob?.type.startsWith('image/')?({'image/jpeg':'jpg','image/webp':'webp','image/png':'png'}[resultBlob.type]||spec.extension):spec.extension;download(blob,id==='gitignore'?'.gitignore':id==='htpasswd'?'.htpasswd':'kelvorian-'+id+'.'+extension);});
  async function raster(file,alwaysPNG=false){
    if(!file)throw Error('invalidFile');
    if(file.size>20*1024**2)throw Error('resourceLimit');
    let blob=file;
    if(file.type==='image/svg+xml'||/\.svg$/i.test(file.name)){
      if(file.size>2*1024**2)throw Error('resourceLimit');
      const {sanitizeSVG}=await import('./sanitize.js'),clean=sanitizeSVG(await file.text());blob=new Blob([clean.svg],{type:'image/svg+xml'});alwaysPNG=true;
    }
    if(!alwaysPNG)return blob;
    const url=URL.createObjectURL(blob);try{const image=new Image();image.src=url;await image.decode();if(image.width*image.height>12000000)throw Error('resourceLimit');const canvas=Object.assign(document.createElement('canvas'),{width:image.width,height:image.height});canvas.getContext('2d').drawImage(image,0,0);return await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));}catch(error){throw Error(error.message==='resourceLimit'?'resourceLimit':'invalidFile');}finally{URL.revokeObjectURL(url);}
  }
  async function previewInput(file){
    if(!file)return;original?.close?.();original=null;
    const clean=await raster(file,true);original=await createImageBitmap(clean);const canvas=$('#selection-canvas');canvas.width=original.width;canvas.height=original.height;canvas.getContext('2d').drawImage(original,0,0);$('#source-preview').hidden=false;
  }
  let pointer=null;
  const selection=$('#selection-canvas'),xy=event=>{const box=selection.getBoundingClientRect();return [Math.max(0,Math.min(100,(event.clientX-box.left)/box.width*100)),Math.max(0,Math.min(100,(event.clientY-box.top)/box.height*100))];};
  selection.addEventListener('pointerdown',event=>{if(!original||busy)return;pointer=xy(event);selection.setPointerCapture(event.pointerId);});
  selection.addEventListener('pointerup',event=>{if(!pointer||!original)return;const end=xy(event),ctx=selection.getContext('2d');ctx.drawImage(original,0,0);ctx.strokeStyle='#d5b76a';ctx.lineWidth=Math.max(2,selection.width/200);
    if(spec.kind==='segment'){form.elements.pointX.value=end[0].toFixed(2);form.elements.pointY.value=end[1].toFixed(2);ctx.beginPath();ctx.arc(end[0]/100*selection.width,end[1]/100*selection.height,selection.width/50,0,Math.PI*2);ctx.stroke();}
    else if(['image-blur','pixelate'].includes(id)){const x=Math.min(pointer[0],end[0]),y=Math.min(pointer[1],end[1]),w=Math.abs(end[0]-pointer[0]),h=Math.abs(end[1]-pointer[1]);if(w>0&&h>0){for(const [key,value]of [['x',x],['y',y],['width',w],['height',h]])form.elements[key].value=value.toFixed(2);ctx.strokeRect(x/100*selection.width,y/100*selection.height,w/100*selection.width,h/100*selection.height);}}pointer=null;
  });
  if($('#signature-pad')){
    const canvas=$('#signature-pad'),ctx=canvas.getContext('2d');let drawing=false;
    const point=event=>{const rect=canvas.getBoundingClientRect();return [(event.clientX-rect.left)/rect.width*canvas.width,(event.clientY-rect.top)/rect.height*canvas.height];};
    canvas.addEventListener('pointerdown',event=>{drawing=true;canvas.setPointerCapture(event.pointerId);ctx.beginPath();ctx.moveTo(...point(event));});
    canvas.addEventListener('pointermove',event=>{if(!drawing)return;ctx.strokeStyle='#9a701c';ctx.lineWidth=3;ctx.lineCap='round';ctx.lineTo(...point(event));ctx.stroke();signatureDrawn=true;});
    canvas.addEventListener('pointerup',()=>drawing=false);$('#clear-signature').onclick=()=>{ctx.clearRect(0,0,canvas.width,canvas.height);signatureDrawn=false;};
  }
  let pdfVersion=0;
  async function pdfPreview(file){
    const version=++pdfVersion;await pdfDocument?.destroy();pdfDocument=null;$('#pdf-thumbnails').replaceChildren();if(!file)return;
    const {openPDF,thumbnail}=await import('./pdf-preview.js');const doc=await openPDF(file,runtime);if(version!==pdfVersion){await doc.destroy();return;}pdfDocument=doc;
    const order=Array.from({length:doc.numPages},(_,i)=>i);
    const drawOrder=()=>{const root=$('#pdf-thumbnails');for(const index of order){const item=root.querySelector('[data-page="'+index+'"]');if(item)root.append(item);}if(form.elements.order)form.elements.order.value=order.map(i=>i+1).join(',');};
    for(let index=0;index<(id==='pdf-reorder'?doc.numPages:1);index++){
      if(version!==pdfVersion)return;const item=document.createElement('article');item.className='pdf-thumbnail';item.dataset.page=index;item.append(await thumbnail(doc,index));const caption=document.createElement('p');caption.textContent=t('x.page')+' '+(index+1);item.append(caption);
      if(id==='pdf-reorder'){for(const delta of [-1,1]){const button=document.createElement('button');button.type='button';button.className='button secondary';button.textContent=t('x.'+(delta<0?'up':'down'));button.onclick=()=>{const current=order.indexOf(index),next=current+delta;if(next<0||next>=order.length)return;[order[current],order[next]]=[order[next],order[current]];drawOrder();};item.append(button);}}
      $('#pdf-thumbnails').append(item);
    }if(id==='pdf-reorder')drawOrder();
  }
  for(const f of spec.fields)if(f.type==='file')form.elements[f.name].addEventListener('change',event=>{
    const file=event.target.files[0];if(!file)return;
    if(f.name==='textFile'){if(file.size>5*1024**2)return status(t('x.resourceLimit'),true);file.text().then(value=>form.elements.text.value=value);}
    else if(f.name==='file'&&spec.kind==='pdf')pdfPreview(file).catch(error=>status(t(error.message==='resourceLimit'?'x.resourceLimit':'invalidFile'),true));
    else if(f.name==='file'&&['image','segment','ocr'].includes(spec.kind))previewInput(file).catch(error=>status(t(error.message==='resourceLimit'?'x.resourceLimit':'invalidFile'),true));
  });
  let ocrWorker=null,cancelled=false;
  bindForm(async data=>{
    const d={};for(const f of spec.fields){if(f.type==='file'){const files=Array.from(form.elements[f.name].files);d[f.name]=f.multiple?files:files[0];}else d[f.name]=f.type==='check'?data.has(f.name):f.type==='multiple'?data.getAll(f.name):data.get(f.name);}d.columnLabel=t('x.column');
    cancelled=false;setBusy(true);
    try{
      if(d.file&&['image','segment','ocr'].includes(spec.kind))d.file=await raster(d.file,id==='svg-to-png'||spec.kind==='ocr');
      if(d.markKind==='image'&&d.markImage)d.markImage=await raster(d.markImage,true);
      let result;
      if(id==='pdf-sign'){
        if(!d.signature&&signatureDrawn)d.signature=await new Promise(resolve=>$('#signature-pad').toBlob(resolve,'image/png'));
        else if(d.signature)d.signature=await raster(d.signature,true);
      }
      if(spec.kind==='ocr'){
        const {createOCR}=await import('./ocr.js');
        ocrWorker=createOCR(runtime,value=>$('#extra-progress').value=value);
        if(cancelled)throw Error('cancelled');result={text:(await ocrWorker.recognize(d.file,d.language)).data.text};await ocrWorker.terminate();ocrWorker=null;
      }else if(id==='pdf-to-text'){
        const {openPDF,extractPDF}=await import('./pdf-preview.js');pdfDocument??=await openPDF(d.file,runtime);
        const selected=pageRange(d.pages,pdfDocument.numPages),text=await extractPDF(pdfDocument,selected,value=>$('#extra-progress').value=value);result={text};if(!text){display(result);status(t('x.noText'));return false;}
      }else if(spec.kind==='mx'){
        const {api}=await import('../lib/ui.js');const response=await api('mx',{domain:d.domain});if(['mxTimeout','servfail'].includes(response.status))throw Error(response.status);result={rows:[{key:'x.lookupStatus',value:t('x.'+response.status)},...response.records.map(record=>({key:String(record.priority),value:record.exchange,raw:true})),{key:'x.ttl',value:response.ttl,unit:'s'}]};
      }else result=await task(id,d);
      if(cancelled)throw Error('cancelled');display(result);return true;
    }finally{if(ocrWorker){await ocrWorker.terminate();ocrWorker=null;}setBusy(false);}
  });
  addEventListener('pagehide',()=>{stopWorker();ocrWorker?.terminate();pdfDocument?.destroy();original?.close?.();if(objectURL)URL.revokeObjectURL(objectURL);},{once:true});
}
