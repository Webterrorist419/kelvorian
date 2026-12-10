import {zipSync} from 'fflate';
import {processImage} from './image-core.js';
import {imageFormats,hasQuality} from './image-formats.js';
import {field,input,select,buttons,errorSlot,$,t,bindForm,download,esc,icon,status,pageData,integer} from './ui.js';
export function imageForm(l,compress=false){return `<form id="tool-form" class="tool-form" novalidate><label class="drop-zone" id="drop-zone">${icon('upload')}<strong>${esc(l.dropFiles)}</strong><span>PNG, JPEG, WebP, GIF, AVIF, SVG, BMP, TIFF, ICO</span><span class="button secondary">${esc(l.browse)}</span><input id="image-files" type="file" accept="image/*,.tif,.tiff,.ico,.bmp" multiple></label><div class="form-grid">${field(l.format,select('format',compress?imageFormats.slice(0,3):imageFormats,compress?'image/webp':'image/png'))}${field(l.quality,input('quality',80,'range','min="1" max="100" aria-describedby="quality-value"')+'<output id="quality-value">80%</output>')}</div>${compress?`<div class="form-grid">${field(l.maxWidth,input('maxWidth','','number','min="1" step="1" placeholder="—"'))}${field(l.maxHeight,input('maxHeight','','number','min="1" step="1" placeholder="—"'))}</div><p class="hint">${esc(l.keepSize)}</p>`:''}${compress?'':`<p class="hint">${esc(l.imageFormatNote)}</p>`}${buttons(l.process)}${errorSlot()}<p class="privacy-hint">${icon('lock')}${esc(l.uploadPrivacy)}</p></form><section class="result-panel image-result"><div class="panel-heading"><h2>${esc(l.files)} <span id="file-count" class="muted">0</span></h2><button class="button secondary" id="clear-files" type="button">${esc(l.clear)}</button></div><div id="image-list" class="image-list" aria-live="polite"></div><button class="button primary" id="download-zip" type="button" disabled>${icon('download')}${esc(l.downloadAll)}</button></section>`;}
const bytes=n=>n<1024?`${n} B`:n<1048576?`${(n/1024).toFixed(1)} KB`:`${(n/1048576).toFixed(2)} MB`;
export function mountImageTool(compress=false){
  let items=[],busy=false,worker=null,workerFailed=false;
  const canWorker=typeof Worker!=='undefined'&&typeof OffscreenCanvas!=='undefined'&&pageData.worker;
  function revoke(item){if(item.preview)URL.revokeObjectURL(item.preview);if(item.outputURL)URL.revokeObjectURL(item.outputURL);}
  function render(){const list=$('#image-list');list.replaceChildren();$('#file-count').textContent=String(items.length);$('#download-zip').disabled=busy||!items.some(i=>i.result);
    for(const [index,item] of items.entries()){
      const el=document.createElement('article');el.className='image-item';
      el.innerHTML=`<img src="${item.outputURL||item.preview}" alt="${esc(item.file.name)}" width="64" height="64"><div class="image-meta"><strong>${esc(item.file.name)}</strong><span>${esc(t('original'))}: ${bytes(item.file.size)}</span>${item.result?`<span>${esc(t('output'))}: ${bytes(item.result.blob.size)} · ${item.result.width} × ${item.result.height}</span><span class="${item.result.blob.size<item.file.size?'saving':'muted'}">${esc(t('saved'))}: ${(100-item.result.blob.size/item.file.size*100).toFixed(1)}%</span>`:''}${item.error?`<span class="form-error">${esc(t(item.error))}</span>`:''}</div><div class="image-actions">${item.result?`<button class="icon-button" type="button" data-download="${index}" aria-label="${esc(t('download'))}">${icon('download')}</button>`:''}<button type="button" class="icon-button" data-remove="${index}" ${busy?'disabled':''} aria-label="${esc(t('remove'))}">${icon('close')}</button></div>`;
      list.append(el);
    }
  }
  function add(files){if(busy)return;for(const file of files){items.push({file,preview:URL.createObjectURL(file)});}render();}
  $('#image-files').addEventListener('change',e=>{add(e.target.files);e.target.value='';});
  const drop=$('#drop-zone');['dragenter','dragover'].forEach(event=>drop.addEventListener(event,e=>{e.preventDefault();drop.classList.add('dragging');}));['dragleave','drop'].forEach(event=>drop.addEventListener(event,e=>{e.preventDefault();drop.classList.remove('dragging');if(event==='drop')add(e.dataTransfer.files);}));
  $('#clear-files').addEventListener('click',()=>{if(busy)return;items.forEach(revoke);items=[];status('');render();});
  function name(item){return (item.file.name.replace(/\.[^.]*$/,'')||'image')+(compress?'-compressed':'-converted')+'.'+imageFormats.find(([mime])=>mime===item.result.blob.type)[2];}
  $('#image-list').addEventListener('click',e=>{const remove=e.target.closest('[data-remove]'),get=e.target.closest('[data-download]');if(remove&&!busy){const index=Number(remove.dataset.remove);revoke(items[index]);items.splice(index,1);render();}if(get){const item=items[Number(get.dataset.download)];download(item.result.blob,name(item));}});
  async function process(file,options){
    if(!canWorker||workerFailed)return processImage(file,options,false);
    return new Promise((resolve,reject)=>{worker??=new Worker(pageData.worker,{type:'module'});worker.onmessage=e=>{if(e.data.error==='invalidFile')processImage(file,options,false).then(resolve,reject);else if(e.data.error)reject(Error(e.data.error));else resolve(e.data);};worker.onerror=()=>{worker.terminate();worker=null;workerFailed=true;processImage(file,options,false).then(resolve,reject);};worker.postMessage({file,options});});
  }
  bindForm(async data=>{
    if(!items.length)throw Error('required');const options={mime:data.get('format'),quality:hasQuality(data.get('format'))?integer(data,'quality',{max:100})/100:1,maxWidth:compress&&data.get('maxWidth')?integer(data,'maxWidth'):0,maxHeight:compress&&data.get('maxHeight')?integer(data,'maxHeight'):0};
    busy=true;$('#clear-files').disabled=true;$('#image-files').disabled=true;
    try {for(const [i,item] of items.entries()){status(`${t('working')} ${i+1} / ${items.length}`);if(item.outputURL)URL.revokeObjectURL(item.outputURL);item.result=null;item.outputURL=null;item.error=null;try{item.result=await process(item.file,options);item.outputURL=URL.createObjectURL(item.result.preview||item.result.blob);}catch(e){item.error=['invalidFile','encodingFailed'].includes(e.message)?e.message:'encodingFailed';}render();}status(`${t('done')} · ${items.filter(i=>i.result).length} / ${items.length}`);}
    finally{busy=false;$('#clear-files').disabled=false;$('#image-files').disabled=false;render();}
    if(!items.some(item=>item.result))throw Error('encodingFailed');
  });
  $('[name=quality]').addEventListener('input',e=>$('#quality-value').textContent=e.target.value+'%');
  $('[name=format]').addEventListener('change',e=>{$('[name=quality]').disabled=!hasQuality(e.target.value);});$('[name=quality]').disabled=!hasQuality($('[name=format]').value);
  $('#download-zip').addEventListener('click',async()=>{const btn=$('#download-zip');btn.disabled=true;try{const files={};let i=0;for(const item of items.filter(i=>i.result))files[`${++i}-${name(item).replace(/[\\/\x00-\x1f]/g,'_')}`]=new Uint8Array(await item.result.blob.arrayBuffer());download(new Blob([zipSync(files,{level:0})],{type:'application/zip'}),'kelvorian-images.zip');}catch{status(t('encodingFailed'),true);}finally{btn.disabled=false;}});
  window.addEventListener('pagehide',()=>{items.forEach(revoke);worker?.terminate();},{once:true});
}
