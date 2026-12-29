import {calculateSubnet} from '../lib/subnet.js';
import {parseEncryption,validateEncryptionPair} from './vless-encryption.js';

export const VERSION='v26.12.22';
export const MAX_JSON=512*1024;
export const inbound=['vless','vmess','trojan','shadowsocks','socks','http','wireguard'];
export const outbound=[...inbound,'freedom','blackhole'];
export const transport=['raw','xhttp','ws','grpc','httpupgrade','kcp'];
export const multiplexLimits={maxInnerConns:32767,xudpMaxInnerConns:32767,maxReuseTimes:2147483647,xudpMaxReuseTimes:2147483647};
export const udp443Policies=['reject','allow','skip'];
export const advancedXHTTP={
  ranges:['xPaddingBytes','sessionIDLength','uplinkChunkSize','scMaxEachPostBytes','scMinPostsIntervalMs','scStreamUpServerSecs'],
  strings:['xPaddingKey','xPaddingHeader','xPaddingPlacement','xPaddingMethod','uplinkHTTPMethod','sessionIDPlacement','sessionIDKey','sessionIDTable','seqPlacement','seqKey','uplinkDataPlacement','uplinkDataKey'],
  flags:['xPaddingObfsMode','noGRPCHeader','noSSEHeader'],
  numbers:['scMaxBufferedPosts','serverMaxHeaderBytes'],
  xmux:['maxConcurrency','maxConnections','cMaxReuseTimes','hMaxRequestTimes','hMaxReusableSecs','hKeepAlivePeriod'],
};
export const xhttpChoices={
  xPaddingPlacement:['cookie','header','query','queryInHeader'],
  xPaddingMethod:['repeat-x','tokenish'],
  sessionIDPlacement:['path','cookie','header','query'],
  seqPlacement:['path','cookie','header','query'],
  uplinkDataPlacement:['auto','body','cookie','header'],
};
export const xhttpServerOnly=['scMaxBufferedPosts','serverMaxHeaderBytes','scStreamUpServerSecs','noSSEHeader'];
export const proxyNames={vless:'VLESS',vmess:'VMess',trojan:'Trojan',shadowsocks:'Shadowsocks',socks:'SOCKS',http:'HTTP',wireguard:'WireGuard',freedom:'Freedom',blackhole:'Blackhole'};
const streamNames={raw:'rawSettings',xhttp:'xhttpSettings',ws:'wsSettings',grpc:'grpcSettings',httpupgrade:'httpupgradeSettings',kcp:'kcpSettings'};
const fail=(key,field)=>{throw Object.assign(Error(key),{field});};
function at(field,validate,...values){
  try{return validate(...values);}
  catch(error){error.field??=field;throw error;}
}
const own=(x,k)=>Object.hasOwn(x,k);
export const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const required=x=>typeof x==='string'&&x.trim()&&x.length<=4096?x:fail('required');
const integer=(x,min,max)=>/^\d+$/.test(String(x))&&Number(x)>=min&&Number(x)<=max?Number(x):fail('invalidInput');
const host=x=>/^[\p{L}\p{N}_.:-]+$/u.test(required(x))?x:fail('invalidInput');
const endpoint=x=>/^(?:\[[a-f\d:]+\]|[\w.-]+):\d{1,5}$/i.test(required(x))&&integer(x.split(':').at(-1),1,65535)?x:fail('invalidInput');
const list=x=>String(x||'').split(/[\s,]+/).filter(Boolean);
const cidrs=x=>list(required(x)).map(value=>{calculateSubnet(value);return value;});
const path=x=>/^\/[^\s#]*$/.test(required(x))?x:fail('invalidInput');
const uuid=x=>/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(required(x))?x:fail('invalidInput');
function key32(value,isURL=false){
  const text=required(value);
  if(isURL?!/^[\w-]{43}$/.test(text):!/^[A-Za-z0-9+/]{43}=$/.test(text))fail('invalidInput');
  if(atob(text.replaceAll('-','+').replaceAll('_','/')).length!==32)fail('invalidInput');
  return text;
}
const encode=bytes=>btoa(String.fromCharCode(...bytes));
const baseurl=s=>s.replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
export const randomKey=()=>encode(crypto.getRandomValues(new Uint8Array(32)));
export async function keyPair(reality=false){
  const pair=await crypto.subtle.generateKey({name:'X25519'},true,['deriveBits']);
  const privateKey=await crypto.subtle.exportKey('jwk',pair.privateKey);
  const publicKey=encode(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey)));
  const secret=privateKey.d;
  return {privateKey:reality?secret:secret.replaceAll('-','+').replaceAll('_','/')+'=',publicKey:reality?baseurl(publicKey):publicKey};
}
export function parseConfig(text){
  if(text.length>MAX_JSON)fail('resourceLimit');
  let nodes=0;
  let value;
  try{value=JSON.parse(text,(_,v)=>{
    if(++nodes>20000)fail('resourceLimit');
    if(typeof v==='number'&&(!Number.isFinite(v)||Number.isInteger(v)&&!Number.isSafeInteger(v)))fail('unsafeNumber');
    return v;
  });}catch(e){if(e instanceof SyntaxError)fail('invalidJSON');throw e;}
  if(!object(value))fail('invalidJSON');
  const stack=[[value,0]];
  while(stack.length){const [node,depth]=stack.pop();if(depth>32)fail('resourceLimit');if(node&&typeof node==='object')for(const child of Object.values(node))stack.push([child,depth+1]);}
  return value;
}
export function permitted(proto,network,security,vision){
  if(!transport.includes(network)||!['none','tls','reality'].includes(security))return false;
  if(security==='reality'&&(!['vless','trojan','vmess'].includes(proto)||!['raw','xhttp','grpc'].includes(network)))return false;
  if(network==='kcp'&&security!=='none')return false;
  return !vision||proto==='vless'&&network==='raw'&&security!=='none';
}
function privateAddress(value){
  if(typeof value!=='string')return false;
  if(value.toLowerCase()==='localhost')return true;
  try{
    const ip=calculateSubnet(value).address;
    return /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|fc[\da-f]{2}:|fd[\da-f]{2}:|fe[89ab][\da-f]:)|^::1$/i.test(ip);
  }catch{return false;}
}
function range(x){
  const [a,b,...rest]=String(x).split('-'), minimum=integer(a,0,2147483647);
  if(rest.length)fail('invalidInput');
  return b===undefined?minimum:minimum+'-'+integer(b,minimum,2147483647);
}
function optionsJSON(x){
  const options=parseConfig(x);
  if(Object.entries(options).some(([k,v])=>k.toLowerCase()==='host'||typeof v!=='string'||/[\r\n]/.test(v)||!/^[-!#$%&'*+.\^_\x60|~\w]+$/.test(k)))fail('invalidInput');
  return options;
}
function stream(d,side,relay,encrypted){
  if(!permitted(d.protocol,d.network,d.security,d.vision&&!encrypted))fail('incompatible','security');
  if(d.security==='none'&&!encrypted&&d.protocol!=='shadowsocks'){
    const address=side==='server'?d.listen:relay;
    if((d.protocol==='vless'||d.protocol==='trojan'&&side==='client')&&!privateAddress(address))
      fail('publicPlain',side==='server'?'listen':'remote');
    if(!d.confirmPlain)fail('plain','confirmPlain');
  }
  const network=d.network,s={network,security:d.security};
  if(['xhttp','ws','httpupgrade'].includes(network))s[streamNames[network]]={path:at('path',path,d.path),...(d.httpHost?{host:at('httpHost',host,d.httpHost)}:{})};
  if(network==='grpc')s.grpcSettings={serviceName:at('serviceName',required,d.serviceName),multiMode:!!d.multiMode};
  if(network==='kcp')s.kcpSettings={mtu:at('kcpMTU',integer,d.kcpMTU,576,1460),tti:at('tti',integer,d.tti,10,100)};
  if(network==='xhttp'){
    if(!['auto','packet-up','stream-up','stream-one'].includes(d.xmode))fail('invalidInput','xmode');
    const x={...s.xhttpSettings,mode:d.xmode};
    if(d.h2Params?.trim())x.h2Params=at('h2Params',parseConfig,d.h2Params);
    if(d.headers?.trim())x.headers=at('headers',optionsJSON,d.headers);
    const applicable=k=>side==='server'||!xhttpServerOnly.includes(k);
    for(const k of advancedXHTTP.ranges)if(d[k]&&applicable(k))x[k]=at(k,range,d[k]);
    for(const k of advancedXHTTP.strings)if(d[k])x[k]=at(k,required,d[k]);
    for(const k of advancedXHTTP.flags)if(d[k]&&applicable(k))x[k]=true;
    for(const k of advancedXHTTP.numbers)if(d[k]&&applicable(k))x[k]=at(k,integer,d[k],0,2147483647);
    for(const [k,allowed] of Object.entries(xhttpChoices))if(x[k]&&!allowed.includes(x[k]))fail('invalidInput',k);
    if(x.xPaddingBytes&&String(x.xPaddingBytes).startsWith('0-'))fail('invalidInput','xPaddingBytes');
    if(x.uplinkHTTPMethod&&!/^[A-Za-z]+$/.test(x.uplinkHTTPMethod))fail('invalidInput','uplinkHTTPMethod');
    if(x.mode!=='packet-up'){
      if(x.uplinkHTTPMethod?.toUpperCase()==='GET')fail('incompatible','uplinkHTTPMethod');
      if(['cookie','header'].includes(x.uplinkDataPlacement))fail('incompatible','uplinkDataPlacement');
    }
    if(side==='client'){
      const xmux=Object.fromEntries(advancedXHTTP.xmux.filter(k=>d[k]).map(k=>[k,k==='hKeepAlivePeriod'?at(k,integer,d[k],0,86400):at(k,range,d[k])]));
      if(own(xmux,'maxConcurrency')&&own(xmux,'maxConnections'))fail('incompatible','maxConnections');
      if(Object.keys(xmux).length)x.xmux=xmux;
      if(d.downloadSettings?.trim()){
        if(x.mode==='stream-one')fail('incompatible','downloadSettings');
        x.downloadSettings=at('downloadSettings',parseConfig,d.downloadSettings);
      }
    }
    s.xhttpSettings=x;
  }
  if(d.security==='tls'){
    s.tlsSettings=side==='server'?{minVersion:'1.2',certificates:[{certificateFile:at('certificateFile',required,d.certificateFile),keyFile:at('keyFile',required,d.keyFile)}]}:
      {serverName:at('serverName',host,d.serverName||relay),minVersion:'1.2'};
  }
  if(d.security==='reality'){
    const shortId=d.shortId||'';
    if(!/^(?:[\da-f]{2}){1,8}$/i.test(shortId))fail('invalidInput','shortId');
    const serverName=at('serverName',host,d.serverName);
    s.realitySettings=side==='server'?{target:at('target',endpoint,d.target),serverNames:[serverName],privateKey:at('realityPrivate',key32,d.realityPrivate,true),shortIds:[shortId]}:
      {fingerprint:'chrome',serverName,password:at('realityPublic',key32,d.realityPublic,true),shortId};
  }
  return s;
}
function auth(d){
  const protocol=d.protocol, flow=d.vision?{flow:'xtls-rprx-vision'}:{};
  if(protocol==='vless'||protocol==='vmess')return {id:at('uuid',uuid,d.uuid),...flow};
  if(protocol==='trojan')return {password:at('password',required,d.password)};
  if(protocol==='shadowsocks'){
    const method=d.method;
    if(!['aes-256-gcm','chacha20-ietf-poly1305','2022-blake3-aes-256-gcm'].includes(method))fail('invalidInput');
    return {method,password:method.startsWith('2022-')?at('password',key32,d.password):at('password',required,d.password)};
  }
  return {user:at('username',required,d.username),pass:at('password',required,d.password)};
}
const log=()=>({loglevel:'warning'});
const baseOutbound=protocol=>({tag:protocol,protocol,settings:{}});
const hasStream=p=>!['wireguard','freedom','blackhole'].includes(p);
export function createConfigs(d){
  if(!['server','client','pair'].includes(d.direction))fail('invalidInput');
  const p=d.protocol, server=d.direction!=='client', client=d.direction!=='server';
  if(server&&!inbound.includes(p)||client&&!outbound.includes(p))fail('incompatible');
  const port=hasStream(p)||p==='wireguard'?at('port',integer,d.port,1,65535):null;
  const remote=client&&port?at('remote',host,d.remote):'';
  const encryptionEnabled=p==='vless'&&['enabled','manual'].includes(d.encryptionMode);
  const decryption=encryptionEnabled&&server?d.decryption:'none';
  const encryption=encryptionEnabled&&client?d.encryption:'none';
  const serverKey=parseEncryption(decryption,'server'),clientKey=parseEncryption(encryption,'client');
  if(encryptionEnabled&&server&&!serverKey)fail('encryptionInvalid','decryption');
  if(encryptionEnabled&&client&&!clientKey)fail('encryptionInvalid','encryption');
  if(server&&client)validateEncryptionPair(serverKey,clientKey);
  const account=hasStream(p)?auth(d):null;
  const configs={};
  if(server){
    let settings;
    if(p==='wireguard')settings=wg(d,'server',remote,port);
    else if(p==='socks')settings={auth:'password',accounts:[account],udp:false};
    else if(p==='http')settings={accounts:[account]};
    else if(p==='shadowsocks')settings={...account,network:'tcp'};
    else settings={clients:[account],...(p==='vless'?{decryption}:{})};
    const incoming={tag:'in',listen:at('listen',host,d.listen),port,protocol:p,settings};
    if(hasStream(p))incoming.streamSettings=stream(d,'server',remote,!!serverKey);
    configs.server={log:log(),inbounds:[incoming],outbounds:[baseOutbound('freedom')]};
  }
  if(client){
    const target=port?{address:remote,port}:null;
    let settings={};
    if(p==='wireguard')settings=wg(d,'client',remote,port);
    else if(p==='blackhole')settings={firewall:[{action:'block'}]};
    else if(hasStream(p)){
      settings={...target,...account};
      if(p==='vless')settings.encryption=encryption;
      if(p==='vmess')settings.security='auto';
      if(p==='vless'||p==='vmess'){
        const mux={};
        for(const [key,max] of Object.entries(multiplexLimits)){
          if(d[key]!=null&&d[key]!=='')mux[key]=at(key,integer,d[key],0,max);
        }
        if(d.xudpProxyUDP443){
          if(!udp443Policies.includes(d.xudpProxyUDP443))fail('invalidInput','xudpProxyUDP443');
          mux.xudpProxyUDP443=d.xudpProxyUDP443;
        }
        if(mux.maxInnerConns||mux.xudpMaxInnerConns)settings.multiplex=mux;
        else if(mux.maxReuseTimes||mux.xudpMaxReuseTimes||mux.xudpProxyUDP443)fail('invalidInput','maxInnerConns');
      }
    }
    const outgoing={tag:'out',protocol:p==='blackhole'?'freedom':p,settings};
    if(hasStream(p))outgoing.streamSettings=stream(d,'client',remote,!!clientKey);
    configs.client={log:log(),inbounds:[{tag:'local',listen:'127.0.0.1',port:at('localPort',integer,d.localPort,1,65535),protocol:'socks',settings:{udp:false}}],outbounds:[outgoing]};
  }
  return configs;
}
function wg(d,side,remote,port){
  const server=side==='server', prefix=server?'server':'client', other=server?'client':'server';
  return {secretKey:at(prefix+'Private',key32,d[prefix+'Private']),address:at(prefix+'Address',cidrs,d[prefix+'Address']),mtu:at('wgMTU',integer,d.wgMTU,576,1500),
    peers:[{publicKey:at(other+'Public',key32,d[other+'Public']),allowedIPs:at(prefix+'Allowed',cidrs,d[prefix+'Allowed']),
      ...(d.psk?{preSharedKey:at('psk',key32,d.psk)}:{}),
      ...(server?{}:{endpoint:at('remote',endpoint,(remote.includes(':')?'['+remote+']':remote)+':'+port),keepAlive:25})}]};
}
const flatProxies=['vless','vmess','trojan','shadowsocks','http','socks'];
const usesId=p=>p==='vless'||p==='vmess';
const legacyKey=p=>usesId(p)?'vnext':'servers';

// Flatten only unambiguous endpoints. Never pick the first account or overwrite an extension.
function flattenOutbound(settings,protocol){
  const key=legacyKey(protocol),targets=settings[key];
  if(!Array.isArray(targets)||targets.length!==1||!object(targets[0]))return;
  const target={...targets[0]},base={...settings};
  delete base[key];
  let account={};
  if(usesId(protocol)||(['http','socks'].includes(protocol)&&own(target,'users'))){
    if(!Array.isArray(target.users)||target.users.length!==1||!object(target.users[0]))return;
    account=target.users[0];
    delete target.users;
  }
  const fields=[...Object.entries(base),...Object.entries(target),...Object.entries(account)];
  const names=new Set(fields.map(([name])=>name.toLowerCase()));
  if(names.size!==fields.length||names.has(key))return;
  return Object.fromEntries(fields);
}

export function importConfig(text){
  const config=parseConfig(text);
  let migrated=false;
  for(const entry of Array.isArray(config.outbounds)?config.outbounds:[]){
    if(!object(entry)||!object(entry.settings))continue;
    const p=entry.protocol;
    if(flatProxies.includes(p)&&own(entry.settings,legacyKey(p))){
      const flat=flattenOutbound(entry.settings,p);
      if(!flat)continue;
      entry.settings=flat;
      migrated=true;
    }
    const s=entry.settings,m=entry.mux;
    if(usesId(p)&&object(m)&&!own(s,'multiplex')&&
       Object.keys(m).every(k=>['enabled','concurrency','xudpConcurrency','xudpProxyUDP443'].includes(k))){
      if(m.enabled===true&&[m.concurrency,m.xudpConcurrency].every(n=>n===undefined||Number.isInteger(n))){
        const maxInnerConns=m.concurrency===undefined||m.concurrency===0?128:Math.max(0,m.concurrency);
        s.multiplex={maxInnerConns,xudpMaxInnerConns:Math.max(0,m.xudpConcurrency??0)};
        if(own(m,'xudpProxyUDP443'))s.multiplex.xudpProxyUDP443=m.xudpProxyUDP443;
        delete entry.mux;
        migrated=true;
      }else if(m.enabled===false&&Object.keys(m).length===1){
        delete entry.mux;
        migrated=true;
      }
    }
    if(['direct','freedom'].includes(p)){
      if(Array.isArray(s.finalRules)&&!own(s,'firewall')){
        s.firewall=s.finalRules;delete s.finalRules;migrated=true;
      }
      for(const rule of Array.isArray(s.firewall)?s.firewall:[]){
        if(object(rule)&&own(rule,'blockDelay')&&!own(rule,'delay')){
          rule.delay=rule.blockDelay;delete rule.blockDelay;migrated=true;
        }
      }
    }
  }
  return {config,migrated};
}

function inspectOutbound(entry,errors,warnings){
  const s=entry.settings,p=entry.protocol;
  if(own(entry,'mux'))warnings.add('legacyMux');
  if(entry.proxySettings!=null)errors.add('legacyProxy');
  if(flatProxies.includes(p)){
    if(!object(s)){errors.add('shape');return;}
    if(own(s,legacyKey(p))){errors.add('legacyOutbound');return;}
    if(typeof s.address!=='string'||!s.address.trim()||!Number.isInteger(s.port)||!validPorts(s.port))errors.add('shape');
    if(usesId(p)&&(typeof s.id!=='string'||!s.id.trim()))errors.add('shape');
  }
  if(usesId(p)&&s?.multiplex!=null){
    const m=s.multiplex;
    if(!object(m)||Object.entries(multiplexLimits).some(([k,max])=>own(m,k)&&(!Number.isInteger(m[k])||m[k]<0||m[k]>max))||
       own(m,'xudpProxyUDP443')&&!['',...udp443Policies].includes(m.xudpProxyUDP443))errors.add('multiplexInvalid');
  }
  if(['freedom','direct'].includes(p)&&s?.firewall!=null){
    if(!Array.isArray(s.firewall)||s.firewall.some(rule=>{
      if(!object(rule)||typeof rule.action!=='string')return true;
      const action=rule.action.toLowerCase();
      return !['allow','block'].includes(action)||action==='allow'&&(rule.delay!=null||rule.reply!=null||rule.logLevel);
    }))errors.add('shape');
  }
}

export function inspectConfig(config){
  const errors=new Set(),warnings=new Set();
  const tagsBySection={inbounds:new Set(),outbounds:new Set()};
  for(const [section,protocols] of [['inbounds',inbound],['outbounds',outbound]]){
    const entries=config[section];
    if(entries===undefined)continue;
    if(!Array.isArray(entries)){errors.add('shape');continue;}
    const tags=tagsBySection[section];
    for(const entry of entries){
      if(!object(entry)||typeof entry.protocol!=='string'){errors.add('shape');continue;}
      if(entry.settings!==undefined&&!object(entry.settings))errors.add('shape');
      if(!protocols.includes(entry.protocol)&&!(section==='outbounds'&&['direct','block'].includes(entry.protocol)))warnings.add('unknownProtocol');
      if(section==='outbounds')inspectOutbound(entry,errors,warnings);
      if(entry.tag!==undefined&&typeof entry.tag!=='string')errors.add('shape');
      if(entry.tag){if(tags.has(entry.tag))errors.add('duplicateTag');tags.add(entry.tag);}
      if(entry.port!==undefined&&!validPorts(entry.port))errors.add('shape');
      if(entry.protocol==='vless'&&(section==='inbounds'||!own(entry.settings??{},'vnext')))inspectVless(entry,section==='inbounds',errors,tagsBySection);
      const s=entry.streamSettings;
      if(s!==undefined&&!object(s)){errors.add('shape');continue;}
      if(!s)continue;
      const network=({tcp:'raw',splithttp:'xhttp',mkcp:'kcp'})[s.network]||s.network||'raw',security=s.security||'none';
      if(network==='xhttp'&&s.xhttpSettings?.h2Params!=null&&!object(s.xhttpSettings.h2Params))errors.add('shape');
      if(!transport.includes(network)||!['none','tls','reality'].includes(security))warnings.add('unknownProtocol');
      else if(security==='reality'&&!['raw','xhttp','grpc'].includes(network))errors.add('incompatible');
      if(security!=='none'&&!object(s[security+'Settings']))warnings.add('securityFields');
      if(s.tlsSettings?.allowInsecure===true)warnings.add('unsafeTLS');
    }
  }
  for(const section of ['routing','dns','log','policy','observatory','reverse']){
    if(own(config,section)&&!object(config[section]))errors.add('shape');
  }
  if(config.reverse!=null)errors.add('legacyReverse');
  inspectRoutes(config,tagsBySection,errors);
  return {errors:[...errors],warnings:[...warnings]};
}
function validPorts(port){
  return String(port).split(',').every(part=>{
    if(!/^\d{1,5}(?:-\d{1,5})?$/.test(part.trim()))return false;
    const [min,max=min]=part.split('-').map(Number);
    return min>=1&&max>=min&&max<=65535;
  })&&(typeof port==='string'||Number.isInteger(port));
}
function inspectVless(entry,server,errors,tags){
  const settings=entry.settings;
  if(!object(settings)){errors.add('shape');return;}
  const users=settings.clients??settings.users;
  const value=server?settings.decryption:settings.encryption;
  for(const user of server?(Array.isArray(users)?users:[]):[settings]){
    if(user?.reverse==null)continue;
    const {tag,sniffing}=user.reverse;
    if(typeof tag!=='string'||!tag||server&&sniffing!=null)errors.add('shape');
    else (server?tags.outbounds:tags.inbounds).add(tag);
  }
  try{
    const encryption=parseEncryption(value,server?'server':'client');
    if(server){
      if(encryption&&settings.fallbacks!=null)errors.add('incompatible');
      if(users!==undefined&&(!Array.isArray(users)||users.some(user=>!object(user)||!!user.encryption)))errors.add('shape');
    }else{
      if(!encryption&&(!entry.streamSettings?.security||entry.streamSettings.security==='none')&&!privateAddress(settings.address)){
        // Xray's private-domain matcher can know about domains unavailable in the browser.
        if(!settings.address||/^[\d.]+$|:/.test(settings.address))errors.add('publicPlain');
      }
    }
  }catch{errors.add('encryptionInvalid');}
}
function inspectRoutes(config,tags,errors){
  const rules=config.routing?.rules, balancers=config.routing?.balancers;
  if((rules!==undefined&&!Array.isArray(rules))||(balancers!==undefined&&!Array.isArray(balancers))){errors.add('shape');return;}
  const destinations=new Set(tags.outbounds);
  for(const key of ['api','metrics'])if(config[key]?.tag)destinations.add(config[key].tag);
  const balancerTags=new Set(balancers?.map(item=>item?.tag));
  for(const rule of rules??[]){
    if(!object(rule)){errors.add('shape');continue;}
    if(rule.outboundTag&&!destinations.has(rule.outboundTag)||rule.balancerTag&&!balancerTags.has(rule.balancerTag))errors.add('referenceTag');
    if(rule.inboundTag!==undefined){
      if(!Array.isArray(rule.inboundTag)||rule.inboundTag.some(tag=>typeof tag!=='string'))errors.add('shape');
      else if(rule.inboundTag.some(tag=>!tags.inbounds.has(tag)&&tag!==config.api?.tag&&tag!==config.metrics?.tag))errors.add('referenceTag');
    }
  }
}
