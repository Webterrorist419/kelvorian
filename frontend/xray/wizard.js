import {escapeHTML as esc} from '../lib/json.js';
import {VERSION,advancedXHTTP,multiplexLimits,udp443Policies,inbound,outbound,permitted,transport,xhttpServerOnly} from './model.js';
import {fieldCaption,fieldHeading,options,parameterInfo,tr} from './fields.js';

export const steps=['main','connection','credentials'];
const sides=['server','client','pair'];

export function action(id,label,primary=false){
  return `<button id="xr-${id}" type="button" class="button ${primary?'primary':'secondary'}">${esc(label)}</button>`;
}

function parameter(locale,key,{value='',type='text',values}={}){
  const meta=parameterInfo(locale,key,{wizard:true});
  const id='xr-field-'+key, error='xr-error-'+key;
  const attributes=`id="${id}" aria-describedby="${error}"`;
  const name=`name="${key}"`;
  const textRules='autocomplete="off" spellcheck="false"';
  let control;
  if(type==='range'){
    const min=tr(locale,'rangeMinimum'),max=tr(locale,'rangeMaximum');
    control=`<div class="xray-range" data-range="${key}">
      <label><small>${esc(min)}</small><input type="number" min="0" max="2147483647" step="1" ${attributes} data-bound="min" autocomplete="off"></label>
      <label><small>${esc(max)}</small><input type="number" min="0" max="2147483647" step="1" aria-describedby="${error}" data-bound="max" autocomplete="off"></label>
    </div>`;
  }else if(values||meta.names){
    control=`<select ${attributes} ${name}>${options(locale,key,values||meta.names,value)}</select>`;
  }else if(type==='textarea'){
    control=`<textarea ${attributes} ${name} rows="3" ${textRules}></textarea>`;
  }else{
    const bounds=type==='number'&&meta.limit?`min="${meta.limit.min}" max="${meta.limit.max}" step="1"`:'';
    const checked=type==='checkbox'?'role="switch" class="xray-switch"':'';
    control=`<input type="${type}" ${attributes} ${name} ${checked} ${bounds} value="${esc(value)}" ${textRules}>`;
  }
  const caption=fieldHeading(locale,`<label class="xray-caption" for="${id}">${fieldCaption(meta)}</label>`,meta);
  return `<div class="xray-param${type==='checkbox'?' xray-param-switch':''}" data-parameter="${key}">${caption}${control}<small id="${error}" class="xray-field-error" hidden></small></div>`;
}

const group=(key,parts,advanced=false)=>`<div class="xray-fields" data-group="${key}"${advanced?' data-advanced hidden':''}>${parts.join('')}</div>`;
const card=(key,label,contents)=>`<section class="xray-card" data-card="${key}"><h3>${esc(label)}</h3>${contents}</section>`;
const expandable=(key,label,contents,extra='')=>`<details class="xray-card xray-disclosure" data-card="${key}" ${extra}><summary>${esc(label)}</summary>${contents}</details>`;

export function renderWizard(locale){
  const text=(key,value='')=>parameter(locale,key,{value});
  const password=key=>parameter(locale,key,{type:'password'});
  const area=key=>parameter(locale,key,{type:'textarea'});
  const number=(key,value='')=>parameter(locale,key,{type:'number',value});
  const select=(key,values,value)=>parameter(locale,key,{values,value});
  const flag=key=>parameter(locale,key,{type:'checkbox'});
  const advancedOption=key=>parameter(locale,key,{type:'range'});
  const name=key=>tr(locale,key);
  const title=name('setupConfig');
  const advancedHTTP=[
    ...advancedXHTTP.ranges.map(advancedOption),
    ...advancedXHTTP.strings.map(key=>parameter(locale,key,{values:parameterInfo(locale,key,{wizard:true}).names&&['',...parameterInfo(locale,key,{wizard:true}).names]})),
    ...advancedXHTTP.flags.map(flag),
    ...advancedXHTTP.numbers.map(key=>number(key)),
  ];
  return `<div class="xray-panel-heading"><h2>${esc(title)}</h2><small>Xray-core ${VERSION}</small></div>
  <nav class="xray-step-list" aria-label="${esc(title)}">
    ${steps.map((key,index)=>`<button class="xray-step" type="button" data-step="${key}" aria-controls="xr-step-${key}"${index===0?' aria-current="step"':''}>${esc(name(key==='main'?'mainSettings':key))}</button>`).join('')}
  </nav>
  <form id="xr-form" autocomplete="off" novalidate>
    <div id="xr-step-main" class="xray-step-panel" data-step-panel="main">
      ${card('mode',name('mainSettings'),
        group('direction',[select('direction',sides,'pair'),select('protocol',outbound,'vless')])+
        group('stream',[select('network',transport,'raw'),select('security',['none','tls','reality'],'tls')]))}
    </div>
    <div id="xr-step-connection" class="xray-step-panel" data-step-panel="connection" hidden>
      ${card('connection',name('connection'),
        group('server',[text('listen','127.0.0.1')])+
        group('remote',[text('remote')])+
        group('client',[number('localPort','1080')],true)+
        group('port',[number('port','443')]))}
      ${card('transport',name('transportOptions'),
        group('route',[text('path','/proxy')])+
        group('httpHost',[text('httpHost')],true)+
        group('grpc',[text('serviceName','proxy')])+
        group('kcp',[number('kcpMTU','1350'),number('tti','20')],true)+
        group('xhttp',[select('xmode',undefined,'auto')],true))}
      ${card('security',name('security'),
        group('plain',[flag('confirmPlain')])+
        group('tlsServer',[text('certificateFile'),text('keyFile')])+
        group('sni',[text('serverName')])+
        group('reality',[text('shortId'),action('short',name('generateShortId'))])+
        group('realityServer',[text('target'),password('realityPrivate'),action('reality-key',name('keys'))])+
        group('realityClient',[text('realityPublic')]))}
      ${expandable('network',name('networkOptions'),
        group('filter',[parameter(locale,'parameterSearch',{type:'search'})])+
        group('grpcAdvanced',[flag('multiMode')])+
        group('xhttpAdvanced',[area('headers'),area('h2Params'),...advancedHTTP])+
        group('multiplex',[...Object.keys(multiplexLimits).map(key=>number(key)),select('xudpProxyUDP443',['',...udp443Policies],'')])+
        group('xmux',[...advancedXHTTP.xmux.map(key=>key==='hKeepAlivePeriod'?number(key):advancedOption(key)),area('downloadSettings')]),
        'data-pro hidden')}
    </div>
    <div id="xr-step-credentials" class="xray-step-panel" data-step-panel="credentials" hidden>
      ${card('credentials',name('credentials'),
        group('uuid',[text('uuid'),action('uuid',locale.generate+' UUID')])+
        group('user',[text('username')])+
        group('pass',[password('password'),action('password',locale.generate)])+
        group('ss',[select('method',undefined,'aes-256-gcm')])+
        group('vision',[flag('vision')],true))}
      ${expandable('vless',name('encryptionSettings'),
        group('encryptionMode',[select('encryptionMode',['off','enabled','manual'],'off')])+
        group('encryptionKeys',[select('authentication',['mlkem768','x25519'],'mlkem768'),action('vless-keys',name('generatePair'))])+
        group('decryption',[password('decryption')])+
        group('encryption',[area('encryption')]))}
      ${card('wireguard','WireGuard',
        group('wg',[number('wgMTU','1420'),password('psk')])+
        group('wgServer',[text('serverAddress','10.17.0.1/32'),text('serverAllowed','10.17.0.2/32'),password('serverPrivate'),action('wg-server',name('keys')+' · '+name('server'))])+
        group('wgClient',[text('clientAddress','10.17.0.2/32'),text('clientAllowed','0.0.0.0/0, ::/0'),password('clientPrivate'),action('wg-client',name('keys')+' · '+name('client'))])+
        group('wgPublic',[text('serverPublic'),text('clientPublic')]))}
      <p class="hint" id="xr-no-credentials" hidden>${esc(name('noCredentials'))}</p>
    </div>
    <div id="xr-wizard-status" class="xray-wizard-status" role="status" hidden>
      <p id="xr-wizard-message"></p>${action('error-jump',name('goToField'))}
    </div>
    <div class="xray-wizard-actions">
      ${action('previous',name('previousStep'))}
      ${action('next',name('nextStep'),true)}
      ${action('generate',name('createJson'),true)}
    </div>
  </form>`;
}

export function applicableSettings(settings){
  const {protocol,network,security,direction,encryptionMode}=settings;
  const server=direction!=='client',client=direction!=='server';
  const wg=protocol==='wireguard',vless=protocol==='vless',uuid=vless||protocol==='vmess';
  const stream=!wg&&!['freedom','blackhole'].includes(protocol);
  const encrypted=vless&&encryptionMode!=='off';
  const xhttp=stream&&network==='xhttp', grpc=stream&&network==='grpc';
  const httpPath=stream&&['ws','xhttp','httpupgrade'].includes(network);
  return {
    direction:true,stream,server:server&&(stream||wg),remote:client&&(stream||wg),client,port:stream||wg,
    route:httpPath,httpHost:httpPath,grpc,kcp:stream&&network==='kcp',xhttp,
    grpcAdvanced:grpc,xhttpAdvanced:xhttp,xmux:xhttp&&client,multiplex:uuid&&client,filter:xhttp||grpc||uuid&&client,
    plain:stream&&security==='none'&&protocol!=='shadowsocks'&&!encrypted,
    tlsServer:stream&&server&&security==='tls',
    sni:stream&&(security==='reality'||client&&security==='tls'),reality:stream&&security==='reality',
    realityServer:stream&&server&&security==='reality',realityClient:stream&&client&&security==='reality',
    uuid,user:['socks','http'].includes(protocol),pass:stream&&!uuid,ss:protocol==='shadowsocks',
    vision:vless&&(encrypted||network==='raw'&&security!=='none'),
    encryptionMode:vless,encryptionKeys:encrypted&&encryptionMode==='enabled',decryption:encrypted&&server,encryption:encrypted&&client,
    wg,wgServer:wg,wgClient:wg,wgPublic:wg,
  };
}

export function readFields(form){
  const values=Object.fromEntries([...form.elements].filter(control=>control.name).map(control=>
    [control.name,control.type==='checkbox'?control.checked:control.value]));
  for(const field of form.querySelectorAll('[data-range]')){
    const [min,max]=[...field.querySelectorAll('input')].map(control=>control.value);
    values[field.dataset.range]=max?min+'-'+max:min;
  }
  return values;
}

export function updateWizard(form,professional,preferredSecurity){
  const controls=form.elements;
  const allowed=controls.direction.value==='client'?outbound:inbound;
  for(const option of controls.protocol.options)option.hidden=option.disabled=!allowed.includes(option.value);
  if(!allowed.includes(controls.protocol.value))controls.protocol.value=allowed[0];
  for(const option of controls.security.options){
    option.disabled=!permitted(controls.protocol.value,controls.network.value,option.value,false);
  }
  const allowedSecurity=[...controls.security.options].filter(option=>!option.disabled).map(option=>option.value);
  controls.security.value=allowedSecurity.includes(preferredSecurity)?preferredSecurity:allowedSecurity.includes('tls')?'tls':'none';
  const visible=applicableSettings(readFields(form));
  for(const row of form.querySelectorAll('[data-group]')){
    row.hidden=!visible[row.dataset.group]||row.hasAttribute('data-advanced')&&!professional;
  }
  const query=controls.parameterSearch.value.trim().toLocaleLowerCase();
  for(const item of form.querySelectorAll('[data-pro] [data-parameter]')){
    const key=item.dataset.parameter;
    item.hidden=xhttpServerOnly.includes(key)&&controls.direction.value==='client'||
      key!=='parameterSearch'&&!!query&&!item.textContent.toLocaleLowerCase().includes(query);
  }
  // Keep the search and choice state when switching between modes.
  for(const item of form.querySelectorAll('[data-card]')){
    const hasGroup=[...item.querySelectorAll('[data-group]')].some(row=>!row.hidden);
    item.hidden=!hasGroup||item.hasAttribute('data-pro')&&!professional;
  }
  form.querySelector('#xr-no-credentials').hidden=visible.uuid||visible.pass||visible.wg;
  for(const key of ['decryption','encryption'])controls[key].readOnly=controls.encryptionMode.value==='enabled';
  return visible;
}

export function connectionRequirements(visible){
  return [
    ...(visible.server?['listen']:[]),...(visible.remote?['remote']:[]),...(visible.port?['port']:[]),
    ...(visible.route?['path']:[]),...(visible.grpc?['serviceName']:[]),
    ...(visible.tlsServer?['certificateFile','keyFile']:[]),
    ...(visible.reality?['serverName','shortId']:[]),
    ...(visible.realityServer?['target','realityPrivate']:[]),
    ...(visible.realityClient?['realityPublic']:[]),
  ];
}
