import {calculateSubnet} from '../lib/subnet.js';

export const VERSION='v26.11.9';
export const MAX_JSON=512*1024;
export const inbound=['vless','vmess','trojan','shadowsocks','socks','http','wireguard'];
export const outbound=[...inbound,'freedom','blackhole'];
export const transport=['raw','xhttp','ws','grpc','httpupgrade','kcp'];
export const advancedXHTTP={
  ranges:['xPaddingBytes','sessionIDLength','uplinkChunkSize','scMaxEachPostBytes','scMinPostsIntervalMs','scStreamUpServerSecs'],
  strings:['xPaddingKey','xPaddingHeader','xPaddingPlacement','xPaddingMethod','uplinkHTTPMethod','sessionIDPlacement','sessionIDKey','sessionIDTable','seqPlacement','seqKey','uplinkDataPlacement','uplinkDataKey'],
  flags:['xPaddingObfsMode','noGRPCHeader','noSSEHeader'],
  numbers:['scMaxBufferedPosts','serverMaxHeaderBytes'],
  xmux:['maxConcurrency','maxConnections','cMaxReuseTimes','hMaxRequestTimes','hMaxReusableSecs','hKeepAlivePeriod'],
};
export const proxyNames={vless:'VLESS',vmess:'VMess',trojan:'Trojan',shadowsocks:'Shadowsocks',socks:'SOCKS',http:'HTTP',wireguard:'WireGuard',freedom:'Freedom',blackhole:'Blackhole'};
const streamNames={raw:'rawSettings',xhttp:'xhttpSettings',ws:'wsSettings',grpc:'grpcSettings',httpupgrade:'httpupgradeSettings',kcp:'kcpSettings'};
const fail=key=>{throw Error(key);};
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
function range(x){
  const [a,b,...rest]=String(x).split('-'), minimum=integer(a,0,2147483647);
  if(rest.length)fail('invalidInput');
  return b===undefined?minimum:minimum+'-'+integer(b,minimum,2147483647);
}
function optionsJSON(x){
  const options=parseConfig(x);
  if(Object.values(options).some(v=>typeof v!=='string'))fail('invalidInput');
  return options;
}
function stream(d,side,relay){
  if(!permitted(d.protocol,d.network,d.security,d.vision))fail('incompatible');
  if(d.security==='none'&&d.protocol!=='shadowsocks'&&!d.confirmPlain)fail('plain');
  const network=d.network,s={network,security:d.security};
  if(['xhttp','ws','httpupgrade'].includes(network))s[streamNames[network]]={path:path(d.path),...(d.httpHost?{host:host(d.httpHost)}:{})};
  if(network==='grpc')s.grpcSettings={serviceName:required(d.serviceName),multiMode:!!d.multiMode};
  if(network==='kcp')s.kcpSettings={mtu:integer(d.kcpMTU,576,1460),tti:integer(d.tti,10,100)};
  if(network==='xhttp'){
    if(!['auto','packet-up','stream-up','stream-one'].includes(d.xmode))fail('invalidInput');
    const x={...s.xhttpSettings,mode:d.xmode};
    if(d.headers?.trim())x.headers=optionsJSON(d.headers);
    for(const k of advancedXHTTP.ranges)if(d[k])x[k]=range(d[k]);
    for(const k of advancedXHTTP.strings)if(d[k])x[k]=required(d[k]);
    for(const k of advancedXHTTP.flags)if(d[k])x[k]=true;
    for(const k of advancedXHTTP.numbers)if(d[k])x[k]=integer(d[k],0,2147483647);
    if(side==='client'){
      const xmux=Object.fromEntries(advancedXHTTP.xmux.filter(k=>d[k]).map(k=>[k,k==='hKeepAlivePeriod'?integer(d[k],0,86400):range(d[k])]));
      if(own(xmux,'maxConcurrency')&&own(xmux,'maxConnections'))fail('incompatible');
      if(Object.keys(xmux).length)x.xmux=xmux;
      if(d.downloadSettings?.trim())x.downloadSettings=parseConfig(d.downloadSettings);
    }
    s.xhttpSettings=x;
  }
  if(d.security==='tls'){
    s.tlsSettings=side==='server'?{minVersion:'1.2',certificates:[{certificateFile:required(d.certificateFile),keyFile:required(d.keyFile)}]}:
      {serverName:host(d.serverName||relay),minVersion:'1.2'};
  }
  if(d.security==='reality'){
    const shortId=d.shortId||'';
    if(!/^(?:[\da-f]{2}){1,8}$/i.test(shortId))fail('invalidInput');
    const serverName=host(d.serverName);
    s.realitySettings=side==='server'?{target:endpoint(d.target),serverNames:[serverName],privateKey:key32(d.realityPrivate,true),shortIds:[shortId]}:
      {fingerprint:'chrome',serverName,password:key32(d.realityPublic,true),shortId};
  }
  return s;
}
function auth(d){
  const protocol=d.protocol, flow=d.vision?{flow:'xtls-rprx-vision'}:{};
  if(protocol==='vless'||protocol==='vmess')return {id:uuid(d.uuid),...flow};
  if(protocol==='trojan')return {password:required(d.password)};
  if(protocol==='shadowsocks'){
    const method=d.method;
    if(!['aes-256-gcm','chacha20-ietf-poly1305','2022-blake3-aes-256-gcm'].includes(method))fail('invalidInput');
    return {method,password:method.startsWith('2022-')?key32(d.password):required(d.password)};
  }
  return {user:required(d.username),pass:required(d.password)};
}
const log=()=>({loglevel:'warning'});
const baseOutbound=protocol=>({tag:protocol,protocol,settings:{}});
const hasStream=p=>!['wireguard','freedom','blackhole'].includes(p);
export function createConfigs(d){
  if(!['server','client','pair'].includes(d.direction))fail('invalidInput');
  const p=d.protocol, server=d.direction!=='client', client=d.direction!=='server';
  if(server&&!inbound.includes(p)||client&&!outbound.includes(p))fail('incompatible');
  const port=hasStream(p)||p==='wireguard'?integer(d.port,1,65535):null;
  const remote=client&&port?host(d.remote):'';
  const account=hasStream(p)?auth(d):null;
  const configs={};
  if(server){
    let settings;
    if(p==='wireguard')settings=wg(d,'server',remote,port);
    else if(p==='socks')settings={auth:'password',accounts:[account],udp:false};
    else if(p==='http')settings={accounts:[account]};
    else if(p==='shadowsocks')settings={...account,network:'tcp'};
    else settings={clients:[account],...(p==='vless'?{decryption:'none'}:{})};
    const incoming={tag:'in',listen:host(d.listen),port,protocol:p,settings};
    if(hasStream(p))incoming.streamSettings=stream(d,'server',remote);
    configs.server={log:log(),inbounds:[incoming],outbounds:[baseOutbound('freedom')]};
  }
  if(client){
    const target=port?{address:remote,port}:null;
    let settings={};
    if(p==='wireguard')settings=wg(d,'client',remote,port);
    else if(p==='vless')settings={vnext:[{...target,users:[{...account,encryption:'none'}]}]};
    else if(p==='vmess')settings={vnext:[{...target,users:[{...account,security:'auto'}]}]};
    else if(['shadowsocks','trojan'].includes(p))settings={servers:[{...target,...account}]};
    else if(['http','socks'].includes(p))settings={servers:[{...target,users:[account]}]};
    const outgoing={tag:'out',protocol:p,settings};
    if(hasStream(p))outgoing.streamSettings=stream(d,'client',remote);
    configs.client={log:log(),inbounds:[{tag:'local',listen:'127.0.0.1',port:integer(d.localPort,1,65535),protocol:'socks',settings:{udp:false}}],outbounds:[outgoing]};
  }
  return configs;
}
function wg(d,side,remote,port){
  const server=side==='server', prefix=server?'server':'client', other=server?'client':'server';
  return {secretKey:key32(d[prefix+'Private']),address:cidrs(d[prefix+'Address']),mtu:integer(d.wgMTU,576,1500),
    peers:[{publicKey:key32(d[other+'Public']),allowedIPs:cidrs(d[prefix+'Allowed']),
      ...(d.psk?{preSharedKey:key32(d.psk)}:{}),
      ...(server?{}:{endpoint:endpoint((remote.includes(':')?'['+remote+']':remote)+':'+port),keepAlive:25})}]};
}
export function inspectConfig(config){
  const errors=new Set(),warnings=new Set();
  for(const [section,protocols] of [['inbounds',inbound],['outbounds',outbound]]){
    const entries=config[section];
    if(entries===undefined)continue;
    if(!Array.isArray(entries)){errors.add('shape');continue;}
    const tags=new Set();
    for(const entry of entries){
      if(!object(entry)||typeof entry.protocol!=='string'){errors.add('shape');continue;}
      if(entry.settings!==undefined&&!object(entry.settings))errors.add('shape');
      if(!protocols.includes(entry.protocol))warnings.add('unknownProtocol');
      if(entry.tag){if(tags.has(entry.tag))errors.add('duplicateTag');tags.add(entry.tag);}
      if(typeof entry.port==='number'&&(!Number.isInteger(entry.port)||entry.port<1||entry.port>65535))errors.add('shape');
      const s=entry.streamSettings;
      if(s!==undefined&&!object(s)){errors.add('shape');continue;}
      if(!s)continue;
      const network=({tcp:'raw',splithttp:'xhttp',mkcp:'kcp'})[s.network]||s.network||'raw',security=s.security||'none';
      if(!transport.includes(network)||!['none','tls','reality'].includes(security))warnings.add('unknownProtocol');
      else if(security==='reality'&&!['raw','xhttp','grpc'].includes(network))errors.add('incompatible');
      if(security!=='none'&&!object(s[security+'Settings']))warnings.add('securityFields');
      if(s.tlsSettings?.allowInsecure===true)warnings.add('unsafeTLS');
    }
  }
  for(const section of ['routing','dns','log','policy','observatory','reverse']){
    if(own(config,section)&&!object(config[section]))errors.add('shape');
  }
  return {errors:[...errors],warnings:[...warnings]};
}
