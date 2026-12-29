import {escapeHTML as esc} from '../lib/json.js';
import {advancedXHTTP,multiplexLimits,udp443Policies,inbound,outbound,proxyNames,transport,xhttpChoices,xhttpServerOnly} from './model.js';

export const tr=(locale,key)=>locale['xray.'+key]??locale[key]??key;
const own=(values,key)=>Object.hasOwn(values,key);
const keys={
  direction:'',encryptionMode:'',authentication:'',parameterSearch:'',remote:'address',localPort:'port',
  uuid:'id',username:'user',password:'password / pass',realityPrivate:'privateKey',realityPublic:'password',
  httpHost:'host',shortId:'shortId / shortIds',serverName:'serverName / serverNames',confirmPlain:'',
  vision:'flow',xmode:'mode',kcpMTU:'mtu',wgMTU:'mtu',psk:'preSharedKey',
  serverAddress:'address',clientAddress:'address',serverAllowed:'allowedIPs',clientAllowed:'allowedIPs',
  serverPrivate:'secretKey',clientPrivate:'secretKey',serverPublic:'publicKey',clientPublic:'publicKey',
};
const groups={
  ports:['port','localPort'],
  address:['remote','listen','serverName','serverNames','httpHost','host','address'],
  formatUUID:['uuid','id'],
  cidr:['serverAddress','clientAddress','serverAllowed','clientAllowed','allowedIPs'],
  tlsFiles:['keyFile','certificateFile'],
  realityKey:['realityPrivate','realityPublic','privateKey'],
  wgKey:['psk','serverPrivate','clientPrivate','serverPublic','clientPublic','secretKey','publicKey','preSharedKey'],
  formatPath:['path'],
  formatTarget:['target','endpoint'],
  formatShort:['shortId','shortIds'],
  formatHeaders:['headers'],
  formatEncryption:['decryption','encryption'],
  formatMode:['encryptionMode','authentication'],
  optionalNumber:['scMaxBufferedPosts','serverMaxHeaderBytes','hKeepAlivePeriod','mark'],
  optionalRange:[...advancedXHTTP.ranges,...advancedXHTTP.xmux.filter(key=>key!=='hKeepAlivePeriod')],
  optionalJSON:['downloadSettings'],
};
const units={
  bytes:['xPaddingBytes','uplinkChunkSize','scMaxEachPostBytes','serverMaxHeaderBytes','kcpMTU','wgMTU','mtu','bufferSizeBytes'],
  ms:['scMinPostsIntervalMs','tti'],
  seconds:['scStreamUpServerSecs','hMaxReusableSecs','hKeepAlivePeriod','tcpKeepAliveIdle','tcpKeepAliveInterval','handshake','connIdle','uplinkOnly','downlinkOnly','keepAlive'],
  kib:['bufferSize'],
};
const enumValues={
  ...xhttpChoices,
  xmode:['auto','packet-up','stream-up','stream-one'],
  security:['none','tls','reality'],
  flow:['','xtls-rprx-vision','xtls-rprx-vision-udp443'],
  loglevel:['debug','info','warning','error','none'],
  maskAddress:['','quarter','half','full'],
  queryStrategy:['UseIP','UseIPv4','UseIPv6'],
  domainStrategy:['AsIs','IPIfNonMatch','IPOnDemand'],
  destOverride:['http','tls','quic','fakedns','fakedns+others'],
  cipher:['aes-256-gcm','chacha20-ietf-poly1305','2022-blake3-aes-256-gcm'],
  minVersion:['','1.0','1.1','1.2','1.3'],
  maxVersion:['','1.0','1.1','1.2','1.3'],
};
const optionNames={
  raw:'RAW (TCP)',xhttp:'XHTTP',ws:'WebSocket',grpc:'gRPC',httpupgrade:'HTTPUpgrade',kcp:'mKCP',
  tls:'TLS',reality:'REALITY',fakedns:'FakeDNS','fakedns+others':'FakeDNS + HTTP/TLS/QUIC',
  quic:'QUIC','xtls-rprx-vision':'XTLS Vision','xtls-rprx-vision-udp443':'XTLS Vision + UDP 443',
  'mlkem768':'ML-KEM-768','x25519':'X25519',
};
const defaults={
  xmode:'auto',mode:'auto',uplinkHTTPMethod:'POST',xPaddingPlacement:'queryInHeader',xPaddingMethod:'repeat-x',
  xPaddingKey:'x_padding',xPaddingHeader:'X-Padding',seqPlacement:'path',sessionIDPlacement:'path',
  uplinkDataPlacement:'auto',security:'none',network:'raw',domainStrategy:'AsIs',queryStrategy:'UseIP',loglevel:'warning',
  xPaddingObfsMode:false,noGRPCHeader:false,noSSEHeader:false,multiMode:false,routeOnly:false,
  dnsLog:false,disableCache:false,disableFallback:false,disableFallbackIfMatch:false,
  statsUserUplink:false,statsUserDownlink:false,statsUserOnline:false,
  statsInboundUplink:false,statsInboundDownlink:false,statsOutboundUplink:false,statsOutboundDownlink:false,
  handshake:4,connIdle:300,uplinkOnly:2,downlinkOnly:5,
};
const numeric={
  ...Object.fromEntries(Object.entries(multiplexLimits).map(([key,max])=>[key,{min:0,max}])),
  port:{min:1,max:65535},localPort:{min:1,max:65535},
  kcpMTU:{min:576,max:1460},wgMTU:{min:576,max:1500},tti:{min:10,max:100},
  scMaxBufferedPosts:{min:0,max:2147483647},serverMaxHeaderBytes:{min:0,max:2147483647},
  hKeepAlivePeriod:{min:0,max:86400},
};
const popupSources={
  protocol:'protocol',remote:'address',listen:'listen',uuid:'id',username:'user',password:'password',
  httpHost:'host',xmode:'mode',security:'security',realityPrivate:'privateKey',realityPublic:'realityPublic',
  shortId:'shortId',serverName:'serverName',psk:'preSharedKey',
};
const clientFields=[...Object.keys(multiplexLimits),'xudpProxyUDP443','remote','localPort','encryption','realityPublic',...advancedXHTTP.xmux,'downloadSettings'];
const serverFields=['listen','decryption','certificateFile','keyFile','target','realityPrivate',...xhttpServerOnly];
const guidance={
  choices:['direction','protocol','network','security','settings','streamSettings'],
  peer:['port','remote','address','listen','localPort','vnext','inbounds','outbounds','sendThrough'],
  access:['uuid','id','user','username','pass','password','auth','users','clients','accounts','email','level','method','flow','vision','confirmPlain','udp'],
  transport:['xmode','mode','serviceName','multiMode','path','httpHost','host','headers','kcpMTU','tti','mtu',
    'rawSettings','tcpSettings','wsSettings','grpcSettings','httpupgradeSettings','kcpSettings','xhttpSettings','splithttpSettings'],
  xhttpPadding:['xPaddingBytes','xPaddingObfsMode','xPaddingKey','xPaddingHeader','xPaddingPlacement','xPaddingMethod'],
  xhttpSession:['sessionIDLength','sessionIDTable','sessionIDKey','sessionIDPlacement','seqKey','seqPlacement'],
  xhttpUpload:['uplinkDataPlacement','uplinkDataKey','uplinkHTTPMethod','uplinkChunkSize','scMaxEachPostBytes','scMinPostsIntervalMs','scMaxBufferedPosts'],
  xhttpResponse:['noGRPCHeader','noSSEHeader','scStreamUpServerSecs','serverMaxHeaderBytes'],
  xmux:['xmux','downloadSettings',...advancedXHTTP.xmux],
  multiplex:['multiplex','xudpProxyUDP443',...Object.keys(multiplexLimits)],
  firewall:['firewall','action','delay','logLevel','reply','customResponseData'],
  tls:['tlsSettings','minVersion','maxVersion','serverName','certificates','certificateFile','keyFile','alpn','allowInsecure'],
  reality:['realitySettings','target','serverNames','realityPrivate','realityPublic','privateKey','shortId','shortIds','fingerprint','spiderX','show'],
  tunnel:['serverAddress','clientAddress','serverPrivate','clientPrivate','serverPublic','clientPublic','serverAllowed','clientAllowed',
    'wgMTU','psk','peers','allowedIPs','endpoint','keepAlive','secretKey','publicKey','preSharedKey'],
  routing:['routing','rules','inboundTag','outboundTag','balancerTag','domain','ip','sourcePort','tag','domainStrategy','targetStrategy'],
  balancers:['balancers','selector','fallbackTag','strategy','observatory','subjectSelector','probeURL','probeInterval','enableConcurrency'],
  dns:['dns','servers','hosts','queryStrategy','clientIp','disableCache','disableFallback','disableFallbackIfMatch'],
  sniffing:['sniffing','enabled','destOverride','routeOnly','metadataOnly','domainsExcluded'],
  sockets:['sockopt','tcpFastOpen','tcpKeepAliveIdle','tcpKeepAliveInterval','mark','interface'],
  logs:['log','loglevel','access','error','dnsLog','maskAddress'],
  policy:['policy','levels','system','handshake','connIdle','uplinkOnly','downlinkOnly','bufferSize',
    'statsUserUplink','statsUserDownlink','statsUserOnline','statsInboundUplink','statsInboundDownlink','statsOutboundUplink','statsOutboundDownlink'],
  reverse:['reverse'],
};

export function optionLabel(locale,value,key=''){
  if(value==='')return tr(locale,'coreDefault');
  if(value==='none'&&key==='security')return tr(locale,'none');
  return locale['xray.option.'+value]??(own(proxyNames,value)?proxyNames[value]:own(optionNames,value)?optionNames[value]:value);
}

export function parameterInfo(locale,key,{wizard=false,path=[],value}={}){
  const mapped=wizard?keys[key]??key:key;
  const semantic=wizard?popupSources[key]??key:key;
  const group=Object.keys(groups).find(name=>groups[name].includes(key));
  const label=locale['xray.'+key]??locale['xray.field.'+key]??tr(locale,'extensionField');
  const names=wizard?({direction:['server','client','pair'],network:transport,method:enumValues.cipher,
    encryptionMode:['off','enabled','manual'],authentication:['mlkem768','x25519']})[key]??enumValues[key]:
    editorOptions(key,path,value);
  const side=wizard?(clientFields.includes(key)?tr(locale,'client'):serverFields.includes(key)?tr(locale,'server'):''):'';
  const unit=Object.keys(units).find(kind=>units[kind].includes(key));
  const limit=numeric[key];
  const contextual=key==='password'&&path.includes('realitySettings')?'realityPublic':semantic;
  const guide=Object.keys(guidance).find(topic=>guidance[topic].includes(key));
  const info=locale['xray.help.'+key]??locale['xray.guide.'+contextual]??(guide?tr(locale,'context.'+guide):'');
  const format=group?tr(locale,group):'';
  const defaultValue=key==='mode'&&!path.includes('xhttpSettings')&&!path.includes('splithttpSettings')||
    key==='domainStrategy'&&path.includes('sockopt')?undefined:defaults[key];
  return {
    label,mapped,unit:unit?tr(locale,'unit.'+unit):'',side,limit,names,
    info:info||format||tr(locale,'extensionHelp'),
    format:info&&format?format:'',
    defaultValue:own(defaults,key)?defaultValue:undefined,
  };
}

function editorOptions(key,path,value){
  if(key==='xudpProxyUDP443'&&path.includes('multiplex'))return udp443Policies;
  if(key==='action'&&path.includes('firewall'))return ['block','allow'];
  if(key==='type'&&path.includes('reply'))return ['none','http','custom'];
  if(key==='mode')return path.some(item=>['xhttpSettings','splithttpSettings'].includes(item))?enumValues.xmode:undefined;
  if(key==='network'&&path.includes('streamSettings'))return transport;
  if(key==='protocol'&&path[0]==='inbounds'&&path.length===2)return inbound;
  if(key==='protocol'&&path[0]==='outbounds'&&path.length===2)return outbound;
  if(key==='domainStrategy'&&!path.includes('routing'))return;
  if(key==='security'&&!path.includes('streamSettings'))return;
  if(key==='destOverride'&&typeof value!=='string')return;
  return own(enumValues,key)?enumValues[key]:undefined;
}

export function fieldHelp(locale,meta){
  const variants=meta.names?.map(value=>value===''?tr(locale,'off'):value).join(', ');
  const defaultValue=meta.defaultValue;
  const spec=[
    [tr(locale,'appliesTo'),meta.side],
    [tr(locale,'allowedValues'),variants||meta.limit&&`${meta.limit.min}–${meta.limit.max}`],
    [tr(locale,'units'),meta.unit],
    [tr(locale,'coreDefault'),defaultValue===undefined?'':typeof defaultValue==='boolean'?tr(locale,defaultValue?'enabled':'off'):String(defaultValue)],
  ].filter(([,value])=>value);
  return `<details class="xray-help"><summary aria-label="${esc(tr(locale,'fieldHelp')+' · '+meta.label)}" title="${esc(tr(locale,'fieldHelp'))}">?</summary>
    <div class="xray-help-content"><p>${esc(meta.info)}</p>${meta.format?`<p>${esc(meta.format)}</p>`:''}
      ${spec.length?`<dl>${spec.map(([term,value])=>`<div><dt>${esc(term)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`:''}
    </div></details>`;
}

export function fieldHeading(locale,label,meta){
  return `<div class="xray-field-heading">${label}${fieldHelp(locale,meta)}</div>`;
}

export function fieldCaption(meta){
  return `<span>${esc(meta.label)}</span>${meta.mapped?`<small class="xray-json-key"><code>${esc(meta.mapped)}</code>${meta.unit?` <span aria-hidden="true">·</span> ${esc(meta.unit)}`:''}</small>`:''}`;
}

export function options(locale,name,values,value){
  return values.map(item=>`<option value="${esc(item)}"${String(value)===item?' selected':''}>${esc(optionLabel(locale,item,name))}</option>`).join('');
}
