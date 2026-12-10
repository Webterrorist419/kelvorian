import {$,esc,field,input,select,check,copyText,download,t} from '../lib/ui.js';
import {highlightJSON} from '../lib/json.js';
import {reportUsage} from '../lib/usage.js';
import {VERSION,MAX_JSON,inbound,outbound,transport,proxyNames,advancedXHTTP,object,createConfigs,parseConfig,inspectConfig,keyPair,randomKey} from '../xray/model.js';

const tr=(l,k)=>l['xray.'+k]||l[k]||k;
const title=k=>t('xray.'+k);
const translator=k=>t('x.'+k);
const choices=values=>values.map(v=>[v,proxyNames[v]||({raw:'RAW (TCP)',xhttp:'XHTTP',ws:'WebSocket',grpc:'gRPC',httpupgrade:'HTTPUpgrade',kcp:'mKCP',tls:'TLS',reality:'REALITY'})[v]||v]);
const action=(id,label,primary=false)=>`<button id="xr-${id}" type="button" class="button ${primary?'primary':'secondary'}">${esc(label)}</button>`;
const box=(l,k,v='',type='text')=>field(tr(l,k),input(k,v,type,'autocomplete="off" spellcheck="false"'));
const area=(l,k)=>field(tr(l,k),`<textarea name="${k}" rows="3" spellcheck="false" autocomplete="off"></textarea>`);
const pick=(l,k,values,v)=>field(tr(l,k),select(k,choices(values),v));
const group=(key,parts)=>`<div class="xray-fields" data-group="${key}">${parts.join('')}</div>`;
const advanced=(l,html)=>`<details class="xray-advanced"><summary>${esc(tr(l,'advanced'))}</summary>${html}</details>`;
const reserved=['inbounds','outbounds','routing','dns','log','policy','observatory','reverse'];

export function render(l){
  const help=tr(l,'scope');
  const direction=field(tr(l,'direction'),select('direction',['server','client','pair'].map(k=>[k,tr(l,k)]),'pair'));
  const advancedHTTP=group('xopts',[
    ...advancedXHTTP.ranges.map(k=>box(l,k)),...advancedXHTTP.strings.map(k=>box(l,k)),
    ...advancedXHTTP.flags.map(k=>check(k,k,false)),...advancedXHTTP.numbers.map(k=>box(l,k,'','number')),
    ...advancedXHTTP.xmux.map(k=>box(l,k)),area(l,'downloadSettings'),
  ]);
  return `<div class="xray"><section class="tool-form"><h2>${esc(tr(l,'wizard'))} · ${VERSION}</h2><p class="hint">${esc(help)}</p>
    <form id="xr-form" autocomplete="off" novalidate>
    ${group('always',[direction,pick(l,'protocol',outbound,'vless')])}
    ${group('server',[box(l,'listen','127.0.0.1')])}
    ${group('remote',[box(l,'remote')])}
    ${group('client',[box(l,'localPort','1080','number')])}
    ${group('port',[box(l,'port','443','number')])}
    ${group('uuid',[box(l,'uuid'),action('uuid',l.generate+' UUID')])}
    ${group('user',[box(l,'username')])}
    ${group('pass',[box(l,'password','','password'),action('password',l.generate)])}
    ${group('ss',[pick(l,'method',['aes-256-gcm','chacha20-ietf-poly1305','2022-blake3-aes-256-gcm'],'aes-256-gcm')])}
    ${group('stream',[pick(l,'network',transport,'raw'),field(tr(l,'security'),select('security',[['none',tr(l,'none')],['tls','TLS'],['reality','REALITY']],'tls'))])}
    ${group('plain',[check('confirmPlain',tr(l,'plain'),false)])}
    ${group('vision',[check('vision','XTLS Vision',false)])}
    ${group('tlsServer',[box(l,'certificateFile'),box(l,'keyFile')])}
    ${group('sni',[box(l,'serverName')])}
    ${group('reality',[box(l,'shortId'),action('short',l.generate+' shortId')])}
    ${group('realityServer',[box(l,'target'),box(l,'realityPrivate','','password'),action('reality-key',tr(l,'keys'))])}
    ${group('realityClient',[box(l,'realityPublic')])}
    ${group('route',[box(l,'path','/proxy'),box(l,'httpHost')])}
    ${group('grpc',[box(l,'serviceName','proxy'),check('multiMode','multiMode',false)])}
    ${group('kcp',[box(l,'kcpMTU','1350','number'),box(l,'tti','20','number')])}
    ${group('xhttp',[pick(l,'xmode',['auto','packet-up','stream-up','stream-one'],'auto'),area(l,'headers')])}
    ${advanced(l,`<p class="hint">${esc(tr(l,'xhttpHint'))}</p>${advancedHTTP}`)}
    ${group('wg',[box(l,'serverAddress','10.17.0.1/32'),box(l,'clientAddress','10.17.0.2/32'),box(l,'serverAllowed','10.17.0.2/32'),box(l,'clientAllowed','0.0.0.0/0, ::/0'),box(l,'wgMTU','1420','number'),box(l,'psk','','password')])}
    ${group('wgServer',[box(l,'serverPrivate','','password'),action('wg-server',tr(l,'keys')+' · '+tr(l,'server'))])}
    ${group('wgClient',[box(l,'clientPrivate','','password'),action('wg-client',tr(l,'keys')+' · '+tr(l,'client'))])}
    ${group('wgPublic',[box(l,'serverPublic'),box(l,'clientPublic')])}
    <p id="xr-wizard-status" class="hint" role="status"></p><div class="button-row">${action('generate',l.generate,true)}</div></form></section>
    <section class="tool-form"><h2>${esc(tr(l,'editor'))}</h2>
      <div class="button-row">${action('server',tr(l,'server'))}${action('client',tr(l,'client'))}${action('imported',l.import)}</div>
      <details class="xray-advanced"><summary>${esc(l.import)}</summary><label class="field"><span>JSON</span><textarea id="xr-source" rows="5" spellcheck="false" autocomplete="off" maxlength="${MAX_JSON}"></textarea></label>
        <div class="button-row">${action('import',l.import)}<label class="button secondary file-button">${esc(l.files)}<input id="xr-file" type="file" accept=".json,application/json,text/plain"></label></div></details>
      <div id="xr-tree"></div>
      <div class="button-row">${action('format',l.beautify)}${action('minify',l.minify)}${action('copy',l.copy)}${action('download',l.download,true)}</div>
      <p class="hint" role="status" id="xr-status"></p><pre class="json-result" id="xr-preview" tabindex="0" aria-label="JSON"></pre></section></div>`;
}

const templates={
  inbounds:()=>({protocol:'socks',tag:'local',listen:'127.0.0.1',port:1080,settings:{udp:false}}),
  outbounds:()=>({protocol:'freedom',tag:'direct',settings:{}}),
  routing:()=>({domainStrategy:'AsIs',rules:[]}),
  dns:()=>({servers:[]}),
  log:()=>({loglevel:'warning'}),
  policy:()=>({levels:{}}),
  observatory:()=>({subjectSelector:[],probeInterval:'1m'}),
  reverse:()=>({bridges:[],portals:[]}),
  sniffing:()=>({enabled:false,destOverride:[]}),
  sockopt:()=>({}),
  mux:()=>({enabled:false}),
  streamSettings:()=>({network:'raw',security:'none'}),
};
const commonFields={routing:['rules','balancers','domainStrategy'],dns:['servers','hosts','queryStrategy'],policy:['levels','system'],log:['loglevel','access','error'],observatory:['subjectSelector','probeURL','probeInterval','enableConcurrency'],reverse:['bridges','portals'],sniffing:['enabled','destOverride','routeOnly'],sockopt:['tcpFastOpen','tcpKeepAliveInterval','domainStrategy','mark','interface'],mux:['enabled','concurrency','xudpConcurrency']};
const groups={inbounds:['sniffing','streamSettings'],outbounds:['mux','streamSettings'],streamSettings:['sockopt']};
const defaults={rules:[],balancers:[],bridges:[],portals:[],servers:[],hosts:{},levels:{},system:{},subjectSelector:[],destOverride:[],enabled:false,routeOnly:false,enableConcurrency:false,tcpFastOpen:false};
const defaultValue=k=>structuredClone(templates[k]?templates[k]():Object.hasOwn(defaults,k)?defaults[k]:'');
const btn=(label,fn)=>{const b=document.createElement('button');b.type='button';b.className='button secondary';b.textContent=label;b.onclick=fn;return b;};
const el=(tag,cls)=>Object.assign(document.createElement(tag),cls?{className:cls}:{});
function treeView(root,config,changed,redraw,problem,opened){
  const preferred=[...reserved,...Object.keys(config).filter(k=>!reserved.includes(k))];
  function branch(parent,key,path=[],depth=0){
    const value=parent[key], here=[...path,key], kind=Array.isArray(value)?'array':object(value)?'object':typeof value;
    const label=String(typeof key==='number'?key+1:key);
    if(depth>=6||value===null||kind!=='object'&&kind!=='array'){
      const box=el('label','field');const name=el('span');name.textContent=label;box.append(name);
      const control=el(kind==='string'||kind==='number'||kind==='boolean'?'input':'textarea');
      if(kind==='boolean'){control.type='checkbox';control.checked=value;}
      else if(kind==='string'||kind==='number'){control.type='text';control.value=String(value);}
      else{control.value=JSON.stringify(value,null,2);control.rows=3;}
      control.autocomplete='off';control.spellcheck=false;box.append(control);
      const update=()=>{
        try{
          let next;
          if(kind==='boolean')next=control.checked;
          else if(kind==='string')next=control.value;
          else if(kind==='number'){
            if(!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(control.value))throw Error('invalidInput');
            next=parseConfig('{"v":'+control.value+'}').v;
          }else next=parseConfig('{"v":'+control.value+'}').v;
          parent[key]=next;control.removeAttribute('aria-invalid');changed();
        }catch(e){control.setAttribute('aria-invalid','true');problem(e.message);}
      };
      control.addEventListener(kind==='string'||kind==='boolean'?'input':'change',update);
      return box;
    }
    const node=el('details','xray-node');node.dataset.node=JSON.stringify(here);const summary=el('summary');summary.textContent=label+(kind==='array'?' · '+value.length:object(value)&&typeof value.protocol==='string'?' · '+value.protocol:'');node.append(summary);
    if(opened.has(node.dataset.node)||depth===0&&['inbounds','outbounds'].includes(key))node.open=true;
    const inside=el('div','xray-node-body');node.append(inside);
    let built=false;
    const populate=()=>{
      if(built||!node.open)return;built=true;
      for(const [k,v]of Object.entries(value)){
        const index=kind==='array'?Number(k):k, row=el('div','xray-row'), controls=el('div','button-row');
        row.append(branch(value,index,here,depth+1));
        if(kind==='array'){
          for(const [delta,text]of [[-1,'↑'],[1,'↓']]){
            const move=btn(text,()=>{const j=index+delta;[value[index],value[j]]=[value[j],value[index]];redraw();});
            move.disabled=index+delta<0||index+delta>=value.length;move.setAttribute('aria-label',delta<0?translator('up'):translator('down'));controls.append(move);
          }
          controls.append(btn(title('duplicate'),()=>{value.splice(index+1,0,structuredClone(v));redraw();}));
        }
        controls.append(btn(t('remove'),()=>{if(kind==='array')value.splice(index,1);else delete value[k];redraw();}));
        row.append(controls);inside.append(row);
      }
      if(kind==='array'){
        const sample=templates[key]?templates[key]():['servers','subjectSelector','destOverride'].includes(key)?'':key==='rules'?{type:'field',outboundTag:''}:{};
        inside.append(btn(title('add'),()=>{value.push(sample);redraw();}));
      }else{
        const suggested=[...(commonFields[key]||[]),...(groups[path[0]]||[]),...(groups[key]||[])].filter(k=>!Object.hasOwn(value,k));
        const layout=el('div','button-row'), name=el('input');name.placeholder=title('field');name.setAttribute('aria-label',title('field'));name.autocomplete='off';
        if(suggested.length){const picks=el('select');picks.setAttribute('aria-label',title('field'));for(const key of ['',...new Set(suggested)])picks.add(new Option(key||title('field'),key));picks.onchange=()=>{name.value=picks.value;};layout.append(picks);}
        const type=el('select');type.setAttribute('aria-label',t('type'));for(const name of ['auto','string','number','boolean','object','array','null'])type.add(new Option(name,name));layout.append(name,type,btn(title('add'),()=>{
          const key=name.value.trim();if(!key||Object.hasOwn(value,key))return problem('shape');
          const initial=type.value==='auto'?defaultValue(key):({string:'',number:0,boolean:false,object:{},array:[],null:null})[type.value];
          Object.defineProperty(value,key,{value:initial,writable:true,configurable:true,enumerable:true});redraw();
        }));inside.append(layout);
      }
    };
    node.addEventListener('toggle',populate);queueMicrotask(populate);return node;
  }
  for(const key of preferred){
    if(Object.hasOwn(config,key)){const row=el('div','xray-row');row.append(branch(config,key),btn(t('remove'),()=>{delete config[key];redraw();}));root.append(row);}
    else root.append(btn(title('add')+' '+key,()=>{config[key]=['inbounds','outbounds'].includes(key)?[]:templates[key]();redraw();}));
  }
}
function mount(){
  const form=$('#xr-form'), props=form.elements, tree=$('#xr-tree'), info=$('#xr-status'), wizard=$('#xr-wizard-status'), preview=$('#xr-preview');
  let configs={},active='',compact=false,output='',timer;
  const read=()=>Object.fromEntries([...props].filter(f=>f.name).map(f=>[f.name,f.type==='checkbox'?f.checked:f.value]));
  const on=(key,fn)=>$('#xr-'+key).addEventListener('click',fn);
  const message=(where,key)=>where.textContent=key?(t('xray.'+key)!=='xray.'+key?title(key):t(key)):'';
  function visibility(){
    const d=read(),sv=d.direction!=='client',cl=d.direction!=='server';
    const available=sv?inbound:outbound;
    for(const option of props.protocol.options){option.hidden=option.disabled=!available.includes(option.value);}
    if(!available.includes(d.protocol))props.protocol.value=available[0];
    const p=props.protocol.value,wg=p==='wireguard',has=!['wireguard','freedom','blackhole'].includes(p),vless=['vless','vmess'].includes(p),{network,security}=d;
    const visible={always:true,server:sv,remote:cl&&(has||wg),client:cl,port:has||wg,uuid:vless,user:['socks','http'].includes(p),pass:has&&!vless,ss:p==='shadowsocks',stream:has,plain:has&&security==='none'&&p!=='shadowsocks',vision:p==='vless'&&network==='raw'&&security!=='none',tlsServer:has&&sv&&security==='tls',sni:has&&(security==='reality'||cl&&security==='tls'),reality:has&&security==='reality',realityServer:has&&sv&&security==='reality',realityClient:has&&cl&&security==='reality',route:has&&['ws','xhttp','httpupgrade'].includes(network),grpc:has&&network==='grpc',kcp:has&&network==='kcp',xhttp:has&&network==='xhttp',xopts:has&&network==='xhttp',wg,wgServer:wg&&sv,wgClient:wg&&cl,wgPublic:wg};
    if(!visible.vision)props.vision.checked=false;
    for(const node of form.querySelectorAll('[data-group]'))node.hidden=!visible[node.dataset.group];
    form.querySelector('details').hidden=!visible.xopts;
    for(const k of [...advancedXHTTP.xmux,'downloadSettings'])props[k].closest('label').hidden=!cl;
  }
  function draft(){try{const result=createConfigs(read());message(wizard,'');return result;}catch(e){message(wizard,e.message);return {};}}
  function refresh(){
    clearTimeout(timer);
    const data=configs[active], provisional=data?{}:draft(), config=data||provisional.server||provisional.client;
    output=config?JSON.stringify(config,null,compact?0:2):'';
    const sized=output.length<=MAX_JSON;
    preview.replaceChildren();
    if(sized&&output){const code=el('code');code.innerHTML=highlightJSON(output);preview.append(code);}
    const checks=config?inspectConfig(config):{errors:[],warnings:[]};
    info.textContent=(!sized?t('x.resourceLimit'):[...checks.errors,...checks.warnings].map(title).join(' · '))||'';
    for(const id of ['format','minify','copy','download'])$('#xr-'+id).disabled=!data||!sized;
    for(const k of ['server','client','imported']){const field=$('#xr-'+k);field.hidden=!configs[k];field.setAttribute('aria-pressed',String(k===active));}
  }
  function redraw(){
    const opened=new Set([...tree.querySelectorAll('details[open]')].map(e=>e.dataset.node));
    tree.replaceChildren();
    if(configs[active])treeView(tree,configs[active],()=>{clearTimeout(timer);timer=setTimeout(refresh,100);},redraw,k=>message(info,k),opened);
    for(const item of tree.querySelectorAll('details'))if(opened.has(item.dataset.node))item.open=true;
    refresh();
  }
  form.addEventListener('submit',e=>e.preventDefault());
  form.addEventListener('input',()=>{visibility();if(!active){clearTimeout(timer);timer=setTimeout(refresh,100);}else draft();});
  on('generate',()=>{const next=draft();if(!Object.keys(next).length)return;Object.assign(configs,next);active=next.server?'server':'client';redraw();reportUsage('success');});
  for(const k of ['server','client','imported'])on(k,()=>{active=k;redraw();});
  const load=()=>{try{configs.imported=parseConfig($('#xr-source').value);$('#xr-source').value='';active='imported';redraw();reportUsage('success');}catch(e){message(info,e.message);}};
  on('import',load);
  $('#xr-file').onchange=async e=>{const file=e.target.files[0];e.target.value='';if(!file)return;try{if(file.size>MAX_JSON)throw Error('resourceLimit');$('#xr-source').value=await file.text();load();}catch(e){message(info,e.message);}};
  on('format',()=>{compact=false;refresh();});
  on('minify',()=>{compact=true;refresh();});
  on('copy',()=>{refresh();if(!$('#xr-copy').disabled)copyText(output);});
  on('download',()=>{refresh();if(!$('#xr-download').disabled)download(new Blob([output],{type:'application/json'}),active==='imported'?'config.json':active+'-config.json');});
  on('uuid',()=>{props.uuid.value=crypto.randomUUID();refresh();});
  on('password',()=>{props.password.value=randomKey();refresh();});
  on('short',()=>{props.shortId.value=Array.from(crypto.getRandomValues(new Uint8Array(8)),v=>v.toString(16).padStart(2,'0')).join('');refresh();});
  const keys=(id,priv,pub,reality=false)=>on(id,async()=>{
    try{const pair=await keyPair(reality);props[priv].value=pair.privateKey;props[pub].value=pair.publicKey;if(reality&&!props.shortId.value)$('#xr-short').click();refresh();}
    catch{message(wizard,'keyError');}
  });
  keys('reality-key','realityPrivate','realityPublic',true);
  keys('wg-server','serverPrivate','serverPublic');
  keys('wg-client','clientPrivate','clientPublic');
  visibility();redraw();
}
if(typeof document!=='undefined')mount();
