import {$,esc,copyText,download,pageData} from '../lib/ui.js';
import {highlightJSON} from '../lib/json.js';
import {reportUsage} from '../lib/usage.js';
import {MAX_JSON,createConfigs,importConfig,inspectConfig,keyPair,randomKey} from '../xray/model.js';
import {generateEncryptionPair} from '../xray/vless-encryption.js';
import {tr} from '../xray/fields.js';
import {action,applicableSettings,connectionRequirements,readFields,renderWizard,steps,updateWizard} from '../xray/wizard.js';
import {editorSections,treeView} from '../xray/editor.js';

import {diagnostics,selectIssue} from '../xray/diagnostics.js';
const stages=['wizard','editor','preview','validator'];

export function render(locale){
  const label=key=>tr(locale,key);
  return `<div class="xray" data-mode="simple">
    <div class="xray-toolbar">
      <div class="xray-tabs" id="xr-tabs" role="tablist" aria-label="${esc(label('setupConfig'))}">
        ${stages.map((key,index)=>`<button id="xr-tab-${key}" type="button" class="button secondary" role="tab" data-stage="${key}"
          aria-controls="xr-panel-${key}" aria-selected="${index===0}" tabindex="${index===0?0:-1}">${esc(label(key==='validator'?'validator':key==='editor'?'visualEditor':key==='preview'?'jsonPreview':'setupConfig'))}</button>`).join('')}
      </div>
      <div class="xray-mode" role="group" aria-label="${esc(label('formMode'))}">
        <button id="xr-simple" type="button" class="button secondary" aria-pressed="true">${esc(label('simpleMode'))}</button>
        <button id="xr-professional" type="button" class="button secondary" aria-pressed="false">${esc(label('professionalMode'))}</button>
      </div>
    </div>
    <p class="hint xray-mode-note" id="xr-mode-note">${esc(label('simpleModeNote'))}</p>
    <p class="hint xray-global-status" role="status" id="xr-status" hidden></p>
    <div class="xray-documents" id="xr-documents" role="group" aria-label="${esc(label('documents'))}" hidden>
      ${action('server',label('server'))}${action('client',label('client'))}${action('imported',label('imported'))}
    </div>
    <div id="xr-check-output" class="xray-check" role="status" hidden></div>
    <section class="xray-panel" id="xr-panel-validator" role="tabpanel" aria-labelledby="xr-tab-validator" hidden>
      <div class="xray-panel-heading"><h2>${esc(label('validator'))}</h2>${action('current',label('checkCurrent'))}</div>
      <label class="field"><span>${esc(label('pasteJson'))}</span><textarea rows="14" id="xr-validate" spellcheck="false" autocomplete="off" autocapitalize="off" aria-describedby="xr-check-input"></textarea></label>
      <div id="xr-check-input" class="xray-check" role="status" hidden></div>
      <div class="button-row"><label class="button secondary file-button">${esc(locale.files)}<input id="xr-check-file" type="file" accept=".json,application/json,text/plain"></label>${action('use-checked',label('importJson'),true)}</div>
    </section>
    <section class="xray-panel" id="xr-panel-wizard" role="tabpanel" aria-labelledby="xr-tab-wizard">
      ${renderWizard(locale)}
    </section>
    <section class="xray-panel" id="xr-panel-editor" role="tabpanel" aria-labelledby="xr-tab-editor" hidden>
      <div class="xray-edit-header">
        <h2>${esc(label('visualEditor'))}</h2>
        <details class="xray-disclosure xray-card xray-import" id="xr-import-box">
          <summary>${esc(label('importJson'))}</summary>
          <label class="field"><span>${esc(label('pasteJson'))}</span><textarea id="xr-source" rows="6" spellcheck="false" autocomplete="off" aria-describedby="xr-check-source"></textarea></label>
          <div class="xray-check" id="xr-check-source" role="status" hidden></div>
          <div class="button-row">${action('import',label('importJson'),true)}<label class="button secondary file-button">${esc(locale.files)}<input id="xr-file" type="file" accept=".json,application/json,text/plain"></label></div>
        </details>
      </div>
      <p class="hint" id="xr-editor-guide">${esc(label('previewGuide'))}</p>
      <div class="xray-editor-layout" id="xr-editor-layout" hidden>
        <label class="xray-mobile-section"><span>${esc(label('editSections'))}</span>
          <select id="xr-section-select">${editorSections.map(key=>`<option value="${key}">${esc(label(key))}</option>`).join('')}</select>
        </label>
        <nav class="xray-sections" id="xr-sections" aria-label="${esc(label('editSections'))}">
          ${editorSections.map((key,index)=>`<button type="button" class="button secondary" data-section="${key}" aria-pressed="${index===0}">${esc(label(key))}</button>`).join('')}
        </nav>
        <div class="xray-edit-content">
          <h3 id="xr-editor-heading" tabindex="-1">${esc(label('inbounds'))}</h3>
          <div id="xr-tree"></div>
        </div>
      </div>
    </section>
    <section class="xray-panel" id="xr-panel-preview" role="tabpanel" aria-labelledby="xr-tab-preview" hidden>
      <div class="xray-panel-heading"><h2>${esc(label('jsonPreview'))}</h2>${action('edit-result',label('visualEditor'))}</div>
      <div class="xray-export-actions button-row">
        ${action('format',locale.beautify)}${action('minify',locale.minify)}${action('copy',locale.copy)}${action('download',locale.download,true)}
      </div>
      <p class="hint" id="xr-preview-guide">${esc(label('previewGuide'))}</p>
      <p class="hint" id="xr-profile-guide" hidden>${esc(label('panelUsers'))}</p>
      <pre class="json-result" id="xr-preview" tabindex="0" aria-label="JSON" hidden></pre>
    </section>
    <p class="hint xray-scope">${esc(label('scope'))}</p>
  </div>`;
}

function mount(locale){
  const label=key=>tr(locale,key);
  const form=$('#xr-form'), props=form.elements;
  const root=form.closest('.xray'), tree=$('#xr-tree'), bar=$('#xr-status'), preview=$('#xr-preview');
  const tabs=[...$('#xr-tabs').querySelectorAll('[role=tab]')];
  const stepButtons=[...root.querySelectorAll('[data-step]')];
  const sectionButtons=[...$('#xr-sections').querySelectorAll('[data-section]')];
  const docs=$('#xr-documents'), sectionSelect=$('#xr-section-select');
  const opening=new Map(), configs={};
  let step='main', stage='wizard', section='inbounds', active='', compact=false, output='';
  let migrated=false;
  let preferredSecurity='tls', formTimer, editTimer, wizardError, attempted=false, showErrors=false;
  const on=(key,fn)=>$('#xr-'+key).addEventListener('click',fn);
  const status=message=>{bar.textContent=message;bar.hidden=!message||stage==='wizard';};
  const professional=()=>root.dataset.mode==='professional';
  const controlFor=key=>key?document.getElementById('xr-field-'+key):null;

  const area=$('#xr-validate'), source=$('#xr-source');
  function live(input,box){
    const invalid=diagnostics(box,input.value,label,issue=>selectIssue(input,issue));
    input.setAttribute('aria-invalid',String(invalid));
    if(input===area)$('#xr-use-checked').disabled=invalid||!input.value.trim();
    return !invalid;
  }
  const check=()=>live(area,$('#xr-check-input'));
  const checkSource=()=>live(source,$('#xr-check-source'));
  for(const [input,run] of [[area,check],[source,checkSource]]){
    let timer;
    input.oninput=()=>{clearTimeout(timer);timer=setTimeout(run,120);};
  }
  function inspectOutput(issue){
    area.value=output;check();showStage('validator');
    if(issue)selectIssue(area,issue);
  }
  on('current',()=>inspectOutput());
  $('#xr-check-file').onchange=async event=>{
    const file=event.target.files[0];event.target.value='';
    if(!file)return;
    try{
      if(file.size>MAX_JSON)throw Error();
      area.value=await file.text();check();
    }catch{area.value='';check();status(label('resourceLimit'));}
  };

  function changeStep(key,focus=false){
    step=key;
    for(const button of stepButtons){
      if(button.dataset.step===key){
        button.setAttribute('aria-current','step');
        if(focus)button.focus();
      }else button.removeAttribute('aria-current');
      $('#'+button.getAttribute('aria-controls')).hidden=button.dataset.step!==key;
    }
    $('#xr-previous').hidden=key===steps[0];
    $('#xr-next').hidden=key===steps.at(-1);
    $('#xr-generate').hidden=key!==steps.at(-1);
  }

  function showStage(key,focus=false){
    stage=key;
    if(key==='editor'&&!professional())setMode(true,false);
    for(const tab of tabs){
      const selected=tab.dataset.stage===key;
      tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;
      $('#'+tab.getAttribute('aria-controls')).hidden=!selected;
      if(selected&&focus)tab.focus();
    }
    bar.hidden=!bar.textContent||stage==='wizard';
    docs.hidden=!active||stage==='wizard';
    if(key==='editor'&&!active)$('#xr-import-box').open=true;
    if(key!=='wizard')refresh();
    else $('#xr-check-output').hidden=true;
    if(key==='validator'){
      if(!area.value&&output)area.value=output;
      check();
    }
  }

  function setMode(pro,leaveEditor=true){
    root.dataset.mode=pro?'professional':'simple';
    $('#xr-simple').setAttribute('aria-pressed',String(!pro));
    $('#xr-professional').setAttribute('aria-pressed',String(pro));
    $('#xr-mode-note').textContent=label(pro?'professionalModeNote':'simpleModeNote');
    updateWizard(form,pro,preferredSecurity);
    if(leaveEditor&&!pro&&stage==='editor')showStage('wizard');
  }

  function takeInput(){
    const values=readFields(form);
    // Keep an inactive switch in memory without applying it to an incompatible transport.
    values.vision=values.vision&&applicableSettings(values).vision;
    for(const input of form.querySelectorAll('input[type=number]')){
      const row=input.closest('[data-group]');
      if(row.hidden||input.closest('[data-parameter]').hidden)continue;
      if(input.validity.badInput||input.validity.rangeUnderflow||input.validity.rangeOverflow||input.validity.stepMismatch){
        const field=input.name||input.closest('[data-range]').dataset.range;
        throw Object.assign(Error('invalidInput'),{field});
      }
    }
    return values;
  }

  function markError(error,global=false){
    const previous=controlFor(wizardError?.field);
    if(previous){
      previous.removeAttribute('aria-invalid');
      $('#xr-error-'+wizardError.field).hidden=true;
    }
    wizardError=error;
    const input=controlFor(error?.field), message=error?label(error.message):'';
    const statusBox=$('#xr-wizard-status');
    statusBox.hidden=!error||!global&&(!input||input.closest('[data-step-panel]').dataset.stepPanel!==step);
    $('#xr-wizard-message').textContent=message;
    $('#xr-error-jump').hidden=!input;
    if(input){
      input.setAttribute('aria-invalid','true');
      const note=$('#xr-error-'+error.field);note.textContent=message;note.hidden=false;
    }
  }

  function jumpToError(){
    const input=controlFor(wizardError?.field);
    if(!input)return;
    if(input.closest('[data-pro], [data-advanced]')){
      setMode(true);props.parameterSearch.value='';
      updateWizard(form,true,preferredSecurity);
    }
    const card=input.closest('details.xray-card');if(card)card.open=true;
    changeStep(input.closest('[data-step-panel]').dataset.stepPanel);
    input.focus();
  }

  function evaluateInput(reportMissing=false){
    try{
      const next=createConfigs(takeInput());markError(null);return next;
    }catch(error){
      const control=controlFor(error.field);
      if(reportMissing||!(error.message==='required'||!control?.value&&error.message==='encryptionInvalid'))markError(error,showErrors);
      else markError(null);
      return null;
    }
  }

  function refresh(){
    clearTimeout(editTimer);
    const data=configs[active], target=data?JSON.stringify(data,null,compact?0:2):'';
    const limit=target.length>MAX_JSON;

    const editingInvalid=!!tree.querySelector('[aria-invalid=true]');
    output=limit?'':target;
    preview.replaceChildren();
    if(output){
      const code=document.createElement('code');
      code.innerHTML=highlightJSON(output);preview.append(code);
    }
    preview.hidden=!output;
    $('#xr-preview-guide').hidden=!!data;
    $('#xr-profile-guide').hidden=active!=='server';
    $('#xr-editor-guide').hidden=!!data;
    $('#xr-editor-layout').hidden=!data;
    $('#xr-edit-result').disabled=!data;
    const show=stage==='editor'||stage==='preview';
    const invalid=diagnostics($('#xr-check-output'),show?output:'',label,inspectOutput,editingInvalid);
    $('#xr-current').disabled=!output;
    status(!show?'':limit?label('resourceLimit'):active==='imported'&&migrated?label('migrated'):'');
    for(const key of ['format','minify','copy','download']){
      const exportButton=['copy','download'].includes(key);
      $('#xr-'+key).disabled=!data||limit||exportButton&&(editingInvalid||invalid);
    }
    docs.hidden=!show||!data;
    for(const key of ['server','client','imported']){
      const button=$('#xr-'+key);button.hidden=!configs[key];
      button.setAttribute('aria-pressed',String(key===active));
    }
  }

  function saveOpen(){
    if(active)opening.set(active+'/'+section,new Set([...tree.querySelectorAll('details[data-node][open]')].map(node=>node.dataset.node)));
  }

  function redraw(preserve=true){
    if(preserve)saveOpen();
    tree.replaceChildren();
    for(const button of sectionButtons)button.setAttribute('aria-pressed',String(button.dataset.section===section));
    sectionSelect.value=section;
    $('#xr-editor-heading').textContent=label(section);
    const data=configs[active];
    if(data)treeView(tree,data,locale,{
      section,opened:opening.get(active+'/'+section)||new Set(),redraw,
      changed:()=>{clearTimeout(editTimer);editTimer=setTimeout(refresh,100);},
      problem:message=>{refresh();status(label(message));},
    });
    refresh();
  }

  function selectDocument(key){
    saveOpen();active=key;redraw(false);
  }

  function generate(){
    clearTimeout(formTimer);attempted=true;showErrors=true;
    const next=evaluateInput(true);
    if(!next){jumpToError();return;}
    for(const key of ['server','client']){
      delete configs[key];
      for(const path of opening.keys())if(path.startsWith(key+'/'))opening.delete(path);
    }
    Object.assign(configs,next);
    active=next.server?'server':'client';
    section=next.server?'inbounds':'outbounds';
    $('#xr-import-box').open=false;
    attempted=showErrors=false;
    redraw(false);showStage('preview',true);reportUsage('success');
  }

  for(const [index,tab] of tabs.entries()){
    tab.onclick=()=>showStage(tab.dataset.stage);
    tab.onkeydown=event=>{
      const next={ArrowLeft:(index+tabs.length-1)%tabs.length,ArrowRight:(index+1)%tabs.length,Home:0,End:tabs.length-1}[event.key];
      if(next===undefined)return;
      event.preventDefault();showStage(tabs[next].dataset.stage,true);
    };
  }
  for(const button of stepButtons)button.onclick=()=>changeStep(button.dataset.step);
  function chooseSection(key){
    saveOpen();section=key;redraw(false);
  }
  for(const button of sectionButtons)button.onclick=()=>chooseSection(button.dataset.section);
  sectionSelect.onchange=()=>chooseSection(sectionSelect.value);
  for(const key of ['server','client','imported'])on(key,()=>selectDocument(key));
  on('simple',()=>setMode(false));
  on('professional',()=>setMode(true));
  on('previous',()=>changeStep(steps[steps.indexOf(step)-1],true));
  on('next',()=>{
    clearTimeout(formTimer);
    if(step==='connection'){
      const current=readFields(form);
      const missing=connectionRequirements(applicableSettings(current)).find(key=>!current[key]?.trim());
      if(missing){
        markError(Object.assign(Error('required'),{field:missing}),true);jumpToError();return;
      }
    }
    evaluateInput(true);
    if(controlFor(wizardError?.field)?.closest('[data-step-panel]').dataset.stepPanel===step){jumpToError();return;}
    changeStep(steps[steps.indexOf(step)+1],true);markError(null);
  });
  on('generate',generate);
  form.addEventListener('submit',event=>{
    event.preventDefault();$('#xr-'+(step===steps.at(-1)?'generate':'next')).click();
  });
  form.addEventListener('input',event=>{
    if(event.target===props.security)preferredSecurity=props.security.value;
    updateWizard(form,professional(),preferredSecurity);
    if(event.target===props.parameterSearch)return;
    clearTimeout(formTimer);formTimer=setTimeout(()=>evaluateInput(attempted),170);
  });
  on('error-jump',jumpToError);
  root.addEventListener('toggle',event=>{
    if(event.target.matches('.xray-help[open]')){
      for(const tip of root.querySelectorAll('.xray-help[open]'))if(tip!==event.target)tip.open=false;
    }
  },true);
  root.addEventListener('keydown',event=>{
    if(event.key!=='Escape')return;
    const tip=root.querySelector('.xray-help[open]');
    if(tip){tip.open=false;tip.querySelector('summary').focus();event.stopPropagation();}
  });
  on('vless-keys',()=>{
    try{
      const keys=generateEncryptionPair(props.authentication.value);
      for(const key of ['decryption','encryption'])props[key].value=keys[key];
      markError(null);
    }catch{markError(Error('encryptionUnavailable'),true);}
  });

  const load=()=>{
    checkSource();
    try{
      const result=importConfig($('#xr-source').value);
      configs.imported=result.config;migrated=result.migrated;
      const ambiguous=inspectConfig(result.config).errors.includes('legacyOutbound');
      if(!ambiguous){source.value='';checkSource();}
      active='imported';section=ambiguous||!result.config.inbounds?'outbounds':'inbounds';
      for(const path of opening.keys())if(path.startsWith('imported/'))opening.delete(path);
      redraw(false);$('#xr-import-box').open=ambiguous;
      $('#xr-editor-heading').focus();reportUsage('success');
    }catch(error){status(label(error.message));}
  };
  on('import',load);
  on('use-checked',()=>{
    if(!check()||!area.value.trim())return;
    source.value=area.value;showStage('editor');load();
  });
  $('#xr-file').onchange=async event=>{
    const file=event.target.files[0];event.target.value='';
    if(!file)return;
    try{
      if(file.size>MAX_JSON)throw Error('resourceLimit');
      $('#xr-source').value=await file.text();load();
    }catch(error){status(label(error.message));}
  };
  on('edit-result',()=>showStage('editor',true));
  on('format',()=>{compact=false;refresh();});
  on('minify',()=>{compact=true;refresh();});
  on('copy',()=>{refresh();if(!$('#xr-copy').disabled)copyText(output);});
  on('download',()=>{
    refresh();
    if(!$('#xr-download').disabled)download(new Blob([output],{type:'application/json'}),active==='imported'?'config.json':active+'-config.json');
  });
  on('uuid',()=>{props.uuid.value=crypto.randomUUID();markError(null);});
  on('password',()=>{props.password.value=randomKey();markError(null);});
  on('short',()=>{props.shortId.value=Array.from(crypto.getRandomValues(new Uint8Array(8)),v=>v.toString(16).padStart(2,'0')).join('');markError(null);});
  function keys(id,privateField,publicField,reality=false){
    on(id,async()=>{
      try{
        const pair=await keyPair(reality);props[privateField].value=pair.privateKey;props[publicField].value=pair.publicKey;
        if(reality&&!props.shortId.value)$('#xr-short').click();
        markError(null);
      }catch{markError(Error('keyError'),true);}
    });
  }
  keys('reality-key','realityPrivate','realityPublic',true);
  keys('wg-server','serverPrivate','serverPublic');keys('wg-client','clientPrivate','clientPublic');
  updateWizard(form,false,preferredSecurity);changeStep('main');redraw(false);
}

if(typeof document!=='undefined')mount(pageData.locale);
