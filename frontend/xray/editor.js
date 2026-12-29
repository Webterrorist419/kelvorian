import {esc} from '../lib/ui.js';
import {advancedXHTTP,multiplexLimits,object,parseConfig} from './model.js';
import {fieldCaption,fieldHeading,options,optionLabel,parameterInfo,tr} from './fields.js';

const templates={
  inbounds:()=>({protocol:'socks',tag:'local',listen:'127.0.0.1',port:1080,settings:{udp:false}}),
  outbounds:()=>({protocol:'freedom',tag:'direct',settings:{}}),
  routing:()=>({domainStrategy:'AsIs',rules:[]}),
  dns:()=>({servers:[]}),
  log:()=>({loglevel:'warning'}),
  policy:()=>({levels:{}}),
  observatory:()=>({subjectSelector:[],probeInterval:'1m'}),
  reverse:()=>({tag:''}),
  sniffing:()=>({enabled:false,destOverride:[]}),
  sockopt:()=>({}),
  multiplex:()=>({maxInnerConns:8}),
  reply:()=>({type:'none'}),
  xudpProxyUDP443:()=>'reject',
  delay:()=>0,
  streamSettings:()=>({network:'raw',security:'none'}),
  tlsSettings:()=>({}),
  realitySettings:()=>({}),
};
const outboundFields=new Map([
  ['vless',['id','encryption','flow','multiplex','reverse']],['vmess',['id','security','multiplex']],
  ['http',['user','pass','headers']],['socks',['user','pass']],['trojan',['password']],['shadowsocks',['method','password']],
]);
const suggestions={
  inbounds:['listen','port','protocol','tag','settings','streamSettings','sniffing'],
  outbounds:['protocol','tag','settings','streamSettings','sendThrough','targetStrategy'],
  routing:['rules','balancers','domainStrategy'],
  rules:['inboundTag','outboundTag','balancerTag','domain','ip','port','sourcePort','network','protocol','user'],
  balancers:['tag','selector','fallbackTag','strategy'],
  dns:['servers','hosts','queryStrategy','clientIp','disableCache','disableFallback','disableFallbackIfMatch','tag'],
  policy:['levels','system'],
  levels:['handshake','connIdle','uplinkOnly','downlinkOnly','statsUserUplink','statsUserDownlink','statsUserOnline','bufferSize'],
  system:['statsInboundUplink','statsInboundDownlink','statsOutboundUplink','statsOutboundDownlink'],
  log:['loglevel','access','error','dnsLog','maskAddress'],
  observatory:['subjectSelector','probeURL','probeInterval','enableConcurrency'],
  reverse:['tag','sniffing'],
  sniffing:['enabled','destOverride','routeOnly','metadataOnly','domainsExcluded'],
  streamSettings:['network','security','rawSettings','wsSettings','grpcSettings','httpupgradeSettings','kcpSettings','xhttpSettings','tlsSettings','realitySettings','sockopt'],
  sockopt:['tcpFastOpen','tcpKeepAliveIdle','tcpKeepAliveInterval','domainStrategy','mark','interface'],
  multiplex:[...Object.keys(multiplexLimits),'xudpProxyUDP443'],
  firewall:['action','network','ip','port','delay','logLevel','reply'],
  reply:['type','customResponseData'],
  tlsSettings:['serverName','certificates','alpn','minVersion','maxVersion','allowInsecure'],
  realitySettings:['serverName','serverNames','target','privateKey','password','shortId','shortIds','fingerprint','spiderX','show'],
  certificates:['certificateFile','keyFile'],
  xhttpSettings:['host','path','mode','headers',...advancedXHTTP.ranges,...advancedXHTTP.strings,...advancedXHTTP.flags,...advancedXHTTP.numbers,'xmux','h2Params','downloadSettings'],
  xmux:advancedXHTTP.xmux,
  grpcSettings:['serviceName','multiMode'],
  wsSettings:['host','path','headers'],
  httpupgradeSettings:['host','path','headers'],
  kcpSettings:['mtu','tti'],
  wireguard:['secretKey','peers','address','mtu'],
  peers:['publicKey','preSharedKey','allowedIPs','endpoint','keepAlive'],
};
const arrayFields=new Set(['rules','balancers','firewall','servers','users','clients','inboundTag','domain','ip',
  'selector','subjectSelector','destOverride','domainsExcluded','certificates','alpn','serverNames','shortIds','peers','allowedIPs']);
const objectFields=new Set(['hosts','levels','system','settings','headers','strategy','rawSettings','wsSettings','grpcSettings',
  'httpupgradeSettings','kcpSettings','xhttpSettings','tlsSettings','realitySettings','xmux','h2Params','downloadSettings']);
const toggleFields=new Set(['enabled','routeOnly','metadataOnly','enableConcurrency','tcpFastOpen','multiMode','allowInsecure',
  'show','dnsLog','disableCache','disableFallback','disableFallbackIfMatch','udp',...advancedXHTTP.flags,
  ...suggestions.levels.filter(key=>key.startsWith('stats')),...suggestions.system]);
const numericFields=new Set(['port','mark','tcpKeepAliveIdle','tcpKeepAliveInterval',...Object.keys(multiplexLimits),'mtu','tti',
  'handshake','connIdle','uplinkOnly','downlinkOnly','bufferSize','keepAlive','level',...advancedXHTTP.numbers,'hKeepAlivePeriod']);
const rangeFields=new Set([...advancedXHTTP.ranges,...advancedXHTTP.xmux.filter(key=>key!=='hKeepAlivePeriod')]);
const types={auto:'typeAuto',string:'typeString',number:'typeNumber',boolean:'typeBoolean',object:'typeObject',array:'typeArray',null:'typeNull'};
const rootKeys=['inbounds','outbounds','routing','dns','log','policy','observatory','reverse'];
export const editorSections=['inbounds','outbounds','credentials','encryptionSettings','transportOptions','security','routing','dns','sniffing','networkOptions','log','policy','other'];
const projections={
  credentials:{keys:['settings']},
  transportOptions:{stream:true,keys:['network','rawSettings','tcpSettings','wsSettings','grpcSettings','httpupgradeSettings','kcpSettings','xhttpSettings','splithttpSettings']},
  security:{stream:true,keys:['security','tlsSettings','realitySettings']},
  sniffing:{keys:['sniffing'],inboundOnly:true},
  networkOptions:{stream:true,keys:['sockopt']},
};

function initial(key){
  if(Object.hasOwn(templates,key))return templates[key]();
  if(arrayFields.has(key))return [];
  if(objectFields.has(key))return {};
  if(toggleFields.has(key))return false;
  if(numericFields.has(key))return 0;
  return '';
}

function element(tag,className){
  const node=document.createElement(tag);
  if(className)node.className=className;
  return node;
}

function button(text,listener){
  const node=element('button','button secondary');
  node.type='button';
  node.textContent=text;
  node.addEventListener('click',listener);
  return node;
}

function assign(owner,key,value){
  Object.defineProperty(owner,key,{value,writable:true,configurable:true,enumerable:true});
}

function sampleItem(key,items,protocol){
  if(key==='inbounds'||key==='outbounds'){
    const sample=templates[key](), base=sample.tag;
    for(let n=1;items.some(item=>item?.tag===sample.tag);n++)sample.tag=base+'-'+n;
    if(key==='inbounds')while(items.some(item=>Number(item?.port)===sample.port))sample.port++;
    return sample;
  }
  if(key==='firewall')return {action:'block'};
  if(key==='rules')return {outboundTag:''};
  if(key==='balancers')return {tag:'',selector:[]};
  if(key==='servers'||key==='subjectSelector'||key==='inboundTag'||key==='domain'||key==='ip'||key==='allowedIPs')return '';
  if(key==='destOverride')return 'http';
  if(['vless','vmess'].includes(protocol)&&['users','clients'].includes(key)){
    return {id:crypto.randomUUID()};
  }
  return {};
}

export function treeView(root,config,locale,{changed,redraw,problem,opened,section}){
  const label=key=>tr(locale,key);
  const text=(key,path,value)=>parameterInfo(locale,key,{path,value});
  let serial=0;
  function primitive(parent,key,path){
    const value=parent[key], field=typeof key==='number'?path.at(-1):key;
    const meta=text(field,path,value);
    if(typeof key==='number')meta.label+=' '+(key+1);
    const row=element('div','xray-tree-value xray-param');
    const id='xr-editor-field-'+(++serial), errorId=id+'-error';
    const kind=typeof value;
    row.innerHTML=fieldHeading(locale,`<label class="xray-caption" for="${id}">${fieldCaption(meta)}</label>`,meta);
    const numberRange=rangeFields.has(field)&&['number','string'].includes(kind)&&/^(?:\d+)(?:-\d+)?$/.test(String(value));
    let update,control;
    if(numberRange){
      const bounds=element('div','xray-range');
      const initial=String(value).split('-');
      const inputs=['rangeMinimum','rangeMaximum'].map((name,index)=>{
        const bound=element('label'), caption=element('small');
        caption.textContent=label(name);bound.append(caption);
        const input=element('input');input.type='number';input.min='0';input.max='2147483647';input.value=initial[index]??'';
        input.setAttribute('aria-describedby',errorId);bound.append(input);bounds.append(bound);
        return input;
      });
      control=inputs[0];
      update=()=>rangeValue(inputs);
      inputs.forEach(input=>input.oninput=()=>apply(inputs.some(node=>node.validity.badInput)));
      row.append(bounds);
    }else{
      control=element(value===null?'textarea':meta.names&&kind==='string'?'select':'input');
      if(control.tagName==='SELECT'){
        const values=meta.names.includes(value)?meta.names:[value,...meta.names];
        control.innerHTML=options(locale,field,values,value);
      }else if(kind==='boolean'){
        control.type='checkbox';control.checked=value;control.className='xray-switch';control.setAttribute('role','switch');
        row.classList.add('xray-param-switch');
      }else if(kind==='number'){
        control.type='number';control.step='any';control.value=String(value);
        if(meta.limit){control.min=meta.limit.min;control.max=meta.limit.max;}
      }else{
        if(value===null)control.rows=2;
        control.value=value===null?'null':value;
      }
      update=()=>kind==='boolean'?control.checked:kind==='number'||value===null?parseConfig('{"v":'+control.value+'}').v:control.value;
      control.oninput=()=>apply(!control.validity.valid);
      row.append(control);
    }
    control.id=id;control.autocomplete='off';control.spellcheck=false;control.setAttribute('aria-describedby',errorId);
    const error=element('small','xray-field-error');error.id=errorId;error.hidden=true;row.append(error);
    function apply(invalid){
      try{
        if(invalid)throw Error('invalidInput');
        const next=update();
        assign(parent,key,next);
        control.removeAttribute('aria-invalid');error.hidden=true;changed();
        if(value===null&&typeof next==='object'&&next!==null)redraw();
      }catch(exception){
        const message=exception.message==='invalidJSON'&&kind==='number'?'invalidInput':exception.message;
        control.setAttribute('aria-invalid','true');error.textContent=label(message);error.hidden=false;
        problem(message);
      }
    }
    return row;
  }
  function rangeValue(inputs){
    const [min,max]=inputs.map(input=>input.value);
    if(!/^\d+$/.test(min)||Number(min)>2147483647||(max&&(!/^\d+$/.test(max)||Number(max)<Number(min)||Number(max)>2147483647)))throw Error('invalidInput');
    return max?Number(min)+'-'+Number(max):Number(min);
  }
  function reveal(container,path){
    container.open=opened.has(JSON.stringify(path));
    container.dataset.node=JSON.stringify(path);
  }
  function lazy(node,render){
    let ready=false;
    const populate=()=>{if(node.open&&!ready){ready=true;render();}};
    node.addEventListener('toggle',populate);
    queueMicrotask(populate);
  }
  function branch(parent,key,path=[]){
    const value=parent[key],here=[...path,key];
    if(value===null||typeof value!=='object')return primitive(parent,key,path);
    const array=Array.isArray(value);
    const entry=config[path[0]]?.[path[1]];
    const legacyList=path[0]==='outbounds'&&['vnext','users','servers'].includes(key)&&outboundFields.has(entry?.protocol);
    const node=element('details','xray-node');
    const summary=element('summary'), container=element('div','xray-node-body');
    const semantic=typeof key==='number'?path.at(-1):key, meta=text(semantic,path,value);
    const caption=element('span','xray-node-caption');
    caption.innerHTML=fieldCaption(meta);
    if(typeof key==='number'){
      const index=element('span','xray-node-index');
      index.textContent=typeof value.tag==='string'&&value.tag?value.tag:String(key+1);
      caption.append(index);
    }else if(array){
      const count=element('span','xray-node-index');count.textContent=String(value.length);caption.append(count);
    }
    summary.append(caption);node.append(summary);
    container.insertAdjacentHTML('beforeend',`<p class="hint xray-object-guide">${esc(meta.info)}</p>`);
    node.append(container);reveal(node,here);
    if(path.length===0&&Array.isArray(value))node.open=true;
    lazy(node,()=>{
      for(const field of Object.keys(value)){
        const child=array?Number(field):field, row=element('div','xray-row'), controls=element('div','xray-row-actions');
        row.append(branch(value,child,here));
        if(array){
          for(const [delta,mark] of [[-1,'↑'],[1,'↓']]){
            const move=button(mark,()=>{const j=child+delta;[value[child],value[j]]=[value[j],value[child]];redraw();});
            move.disabled=child+delta<0||child+delta>=value.length;
            move.setAttribute('aria-label',locale[delta<0?'x.up':'x.down']);
            controls.append(move);
          }
          if(!legacyList)controls.append(button(label('duplicate'),()=>{value.splice(child+1,0,structuredClone(value[child]));redraw();}));
        }
        controls.append(button(locale.remove,()=>{if(array)value.splice(child,1);else delete value[child];redraw();}));
        row.append(controls);container.append(row);
      }
      if(!array){
        const kind=typeof key==='number'?path.at(-1):key;
        let names=Object.hasOwn(suggestions,kind)?suggestions[kind]:[];
        if(key==='settings'&&entry?.protocol==='wireguard')names=suggestions.wireguard;
        else if(key==='settings'&&path[0]==='outbounds'&&path.length===2){
          if(outboundFields.has(entry.protocol))names=['address','port',...outboundFields.get(entry.protocol),'level','email'];
          if(['direct','freedom'].includes(entry.protocol))names=['firewall','redirect'];
        }else if(path[0]==='inbounds'&&['vless','vmess','trojan'].includes(entry?.protocol)){
          if(key==='settings'&&!Object.hasOwn(value,'users'))names=['clients',...(entry.protocol==='vless'?['decryption']:[])];
          if(entry.protocol==='vless'&&['users','clients'].includes(kind))names=['id','email','level','flow','reverse'];
          if(kind==='reverse')names=['tag'];
        }else if(path.includes('levels')&&path.at(-1)==='levels')names=suggestions.levels;
        if(kind==='levels')names=[];
        addField(container,value,names,here);
      }else if(!legacyList){
        container.append(button(label('add')+' · '+label('sample'),()=>{
          value.push(sampleItem(key,value,entry?.protocol));redraw();
        }));
      }
    });
    return node;
  }
  function addField(container,owner,names,path){
    const wrapper=element('details','xray-add-field'), summary=element('summary'), fields=element('div','xray-fields');
    summary.textContent=label('addField');wrapper.append(summary,fields);
    const available=names.filter(name=>!Object.hasOwn(owner,name));
    if(available.length){
      const pick=element('select');
      pick.setAttribute('aria-label',label('addField'));
      pick.add(new Option(label('chooseField'),''));
      for(const key of available)pick.add(new Option(text(key,path).label+' · '+key,key));
      pick.addEventListener('change',()=>{
        if(!available.includes(pick.value)||Object.hasOwn(owner,pick.value))return;
        assign(owner,pick.value,initial(pick.value));redraw();
      });
      fields.append(pick);
    }
    const name=element('input'), type=element('select');
    name.placeholder=label('field');name.autocomplete='off';name.setAttribute('aria-label',label('field'));
    type.setAttribute('aria-label',locale.type);
    for(const [value,title] of Object.entries(types))type.add(new Option(label(title),value));
    fields.append(name,type,button(label('add'),()=>{
      const key=name.value.trim();
      if(!key||Object.hasOwn(owner,key)){problem('shape');return;}
      const defaults={string:'',number:0,boolean:false,object:{},array:[],null:null};
      assign(owner,key,type.value==='auto'?initial(key):defaults[type.value]);redraw();
    }));
    container.append(wrapper);
  }
  function rootField(parent,key,path=[]){
    if(Object.hasOwn(parent,key)){
      const row=element('div','xray-row');
      row.append(branch(parent,key,path),button(locale.remove,()=>{delete parent[key];redraw();}));
      return row;
    }
    return button(label('add')+' · '+text(key,path).label,()=>{
      assign(parent,key,parent===config&&['inbounds','outbounds'].includes(key)?[]:initial(key));redraw();
    });
  }
  function projectConnections(){
    const isEncryption=section==='encryptionSettings', projection=projections[section];
    const sides=projection?.inboundOnly?['inbounds']:['inbounds','outbounds'];
    let found=false;
    for(const side of sides){
      if(!Array.isArray(config[side]))continue;
      config[side].forEach((value,index)=>{
        if(!object(value)||isEncryption&&value.protocol!=='vless')return;
        const path=[side,index], panel=element('section','xray-card');
        const title=element('h3');
        title.textContent=label(side)+' · '+(value.tag||index+1)+(value.protocol?' · '+optionLabel(locale,value.protocol):'');
        if(isEncryption){
          const settings=value.settings;
          if(side==='outbounds'&&object(settings)&&Object.hasOwn(settings,'vnext'))return;
          if(!object(settings)){
            panel.append(title,rootField(value,'settings',path));root.append(panel);found=true;return;
          }
          panel.append(title,rootField(settings,side==='inbounds'?'decryption':'encryption',[...path,'settings']));
        }else if(projection.stream){
          const stream=value.streamSettings;
          panel.append(title);
          if(object(stream)){
            const relevant=projection.keys.filter(key=>Object.hasOwn(stream,key));
            const choose=section==='transportOptions'?'network':section==='security'?'security':'sockopt';
            const keys=relevant.includes(choose)?relevant:[choose,...relevant];
            for(const key of keys)panel.append(rootField(stream,key,[...path,'streamSettings']));
            if(section==='transportOptions'||section==='security')addField(panel,stream,projection.keys,[...path,'streamSettings']);
          }else if(stream===undefined)panel.append(rootField(value,'streamSettings',path));
          else panel.append(branch(value,'streamSettings',path));
        }else panel.append(title,...projection.keys.map(key=>rootField(value,key,path)));
        root.append(panel);found=true;
      });
    }
    if(!found){
      const empty=element('p','hint');empty.textContent=label('emptySection');root.append(empty);
    }
  }
  if(Object.hasOwn(projections,section)||section==='encryptionSettings')projectConnections();
  else if(section==='other'){
    for(const key of Object.keys(config).filter(name=>!rootKeys.slice(0,6).includes(name)))root.append(rootField(config,key));
    if(!Object.hasOwn(config,'observatory'))root.append(rootField(config,'observatory'));
    addField(root,config,[],[]);
  }else root.append(rootField(config,section));
}
