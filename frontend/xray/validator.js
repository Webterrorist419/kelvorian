import {parseTree,findNodeAtLocation,getLocation,ParseErrorCode} from 'jsonc-parser';
import {MAX_JSON,inspectConfig,object,inbound,outbound,multiplexLimits,udp443Policies} from './model.js';

const text=v=>typeof v==='string'&&v.trim().length>0;
const port=v=>Number.isInteger(v)&&v>0&&v<=65535;
const ports=v=>port(v)||typeof v==='string'&&v.split(',').every(part=>{
  const [a,b=a]=part.trim().split('-').map(Number);
  return /^\d{1,5}(-\d{1,5})?$/.test(part.trim())&&port(a)&&port(b)&&a<=b;
});
const shortId=v=>typeof v==='string'&&/^(?:[\da-f]{2}){0,8}$/i.test(v);
const id=v=>text(v)&&(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v)||new TextEncoder().encode(v).length<=30);
const jsonPath=parts=>'$'+parts.map(k=>typeof k==='number'?'['+k+']':/^[a-zA-Z_]\w*$/.test(k)?'.'+k:'['+JSON.stringify(k)+']').join('');
const syntaxHints=new Map([
  [ParseErrorCode.CommaExpected,','],[ParseErrorCode.ColonExpected,':'],
  [ParseErrorCode.CloseBraceExpected,'}'],[ParseErrorCode.CloseBracketExpected,']'],
  [ParseErrorCode.UnexpectedEndOfString,'"'],[ParseErrorCode.PropertyNameExpected,'"key"'],
  [ParseErrorCode.ValueExpected,'value'],[ParseErrorCode.EndOfFileExpected,'EOF']
]);

// Offsets are UTF-16 indices, matching textarea.setSelectionRange.
export function validateText(source){
  const issues=[];
  let root,invalid=false;
  function report(parts,key,detail='',warning=false,node){
    if(!warning)invalid=true;
    if(issues.length>=50)return;
    const search=parts.slice();
    while(!node&&root){
      node=findNodeAtLocation(root,search);
      if(!search.length)break;
      search.pop();
    }
    const offset=node?.offset??0,length=Math.max(1,node?.length??1);
    const before=source.slice(0,offset),line=before.split(/\r\n?|\n/).length;
    const column=offset-Math.max(before.lastIndexOf('\n'),before.lastIndexOf('\r'));
    issues.push({key,detail,path:jsonPath(parts),warning,offset,length,line,column});
  }
  try{
    if(source.length>MAX_JSON||new TextEncoder().encode(source).length>MAX_JSON)report([],'resourceLimit');
    else{
      const syntax=[];
      root=parseTree(source,syntax,{disallowComments:true,allowTrailingComma:false});
      if(syntax.length){
        const e=syntax[0];
        report(getLocation(source,e.offset).path,'invalidJSON',syntaxHints.get(e.error)||'',false,e);
      }else{
        let nodes=0;
        function visit(node,path){
          if(++nodes>20000||path.length>32)throw new RangeError();
          if(node.type==='number'&&(!Number.isFinite(node.value)||Number.isInteger(node.value)&&!Number.isSafeInteger(node.value)))report(path,'unsafeNumber','',false,node);
          if(node.type==='object'){
            const seen=new Set();
            for(const prop of node.children){
              const [key,value]=prop.children,here=[...path,key.value];
              if(seen.has(key.value))report(here,'duplicateKey','',false,key);
              seen.add(key.value);visit(value,here);
            }
          }
          if(node.type==='array')node.children.forEach((v,i)=>visit(v,[...path,i]));
        }
        visit(root,[]);
        if(!invalid){
          const config=JSON.parse(source);
          validateConfig(config,report);
          if(!invalid&&object(config))for(const key of inspectConfig(config).errors)report([],key);
        }
      }
    }
  }catch(e){report([],e instanceof RangeError?'resourceLimit':'invalidJSON');}
  issues.sort((a,b)=>Number(a.warning)-Number(b.warning));
  return {issues,invalid};
}

function validateConfig(config,report){
  if(!object(config))return report([],'shape','{}');
  const tags={inbounds:new Set(),outbounds:new Set()};
  for(const key of ['api','metrics'])if(text(config[key]?.tag))tags.outbounds.add(config[key].tag);
  const known=new Set(['inbounds','outbounds','routing','dns','log','policy','observatory','burstObservatory','reverse','api','metrics','stats','transport','fakedns','version']);
  for(const [k,v] of Object.entries(config)){
    if(!known.has(k))report([k],'unknownKey','',true);
    else if(!['inbounds','outbounds','fakedns','version'].includes(k)&&!object(v))report([k],'shape','{}');
  }
  if(config.reverse!=null)report(['reverse'],'legacyReverse');
  if(config.inbounds===undefined&&config.outbounds===undefined)report([],'noEndpoints');
  for(const section of ['inbounds','outbounds']){
    const entries=config[section],server=section==='inbounds';
    if(entries===undefined)continue;
    if(!Array.isArray(entries)){report([section],'shape','[]');continue;}
    if(!entries.length&&!config[server?'outbounds':'inbounds']?.length)report([section],'noEndpoints');
    entries.forEach((entry,i)=>{
      const base=[section,i];
      const fail=(keys,key='shape',detail='',warning=false)=>report([...base,...keys],key,detail,warning);
      if(!object(entry))return fail([],'shape','{}');
      const {protocol:p,tag,settings:s,streamSettings:stream}=entry;
      if(!text(p))fail(['protocol'],'required');
      if(tag!==undefined){
        if(typeof tag!=='string')fail(['tag']);
        else if(tag&&tags[section].has(tag))fail(['tag'],'duplicateTag');
        else if(tag)tags[section].add(tag);
      }
      if(entry.port!==undefined&&!ports(entry.port))fail(['port'],'portRange');
      if(server&&entry.port===undefined&&!/^[@/]/.test(String(entry.listen??'')))fail(['port'],'required');
      if(s!==undefined&&!object(s))fail(['settings'],'shape','{}');
      const flat=['vless','vmess','trojan','shadowsocks','http','socks'].includes(p);
      const usesId=p==='vless'||p==='vmess';
      if(s===undefined&&(usesId||p==='trojan'||p==='shadowsocks'||!server&&flat))fail(['settings'],'required');
      if(object(s)){
        const field=(k,...args)=>fail(['settings',k],...args);
        const legacy=usesId?'vnext':'servers';
        if(!server&&flat){
          if(Object.hasOwn(s,legacy))field(legacy,'legacyOutbound');
          else{
            if(!text(s.address)||/\s/.test(s.address))field('address','invalidInput');
            if(!port(s.port))field('port','portRange');
            if(usesId&&!id(s.id))field('id','formatUUID');
            if(['trojan','shadowsocks'].includes(p)&&!text(s.password))field('password','required');
          }
        }
        const clients=s.clients!=null?'clients':'users';
        const user=(v,path)=>{
          if(!object(v))return fail(path,'shape','{}');
          if(server&&usesId&&!id(v.id))fail([...path,'id'],'formatUUID');
          if(server&&p==='trojan'&&!text(v.password))fail([...path,'password'],'required');
          if(p==='vless'&&v.flow!=null&&!['','xtls-rprx-vision',...(!server?['xtls-rprx-vision-udp443']:[])].includes(v.flow))fail([...path,'flow'],'invalidInput','xtls-rprx-vision');
          if(text(v.reverse?.tag))tags[server?'outbounds':'inbounds'].add(v.reverse.tag);
        };
        if(server&&(usesId||p==='trojan')){
          if(s[clients]===undefined)fail(['settings','clients'],'required','',true);
          else if(!Array.isArray(s[clients]))field(clients,'shape','[]');
          else s[clients].forEach((v,j)=>user(v,['settings',clients,j]));
        }else if(!server)user(s,['settings']);
        if(usesId&&object(s.multiplex)){
          const m=s.multiplex;
          for(const [k,max] of Object.entries(multiplexLimits))if(Object.hasOwn(m,k)&&(!Number.isInteger(m[k])||m[k]<0||m[k]>max))fail(['settings','multiplex',k],'invalidInput','0–'+max);
          if(Object.hasOwn(m,'xudpProxyUDP443')&&!['',...udp443Policies].includes(m.xudpProxyUDP443))fail(['settings','multiplex','xudpProxyUDP443'],'invalidInput',udp443Policies.join(' / '));
        }
      }
      if(stream!==undefined&&!object(stream))fail(['streamSettings'],'shape','{}');
      if(object(stream)){
        for(const k of ['tlsSettings','realitySettings','xhttpSettings','wsSettings','grpcSettings','tcpSettings','sockopt']){
          if(k in stream&&!object(stream[k]))fail(['streamSettings',k],'shape','{}');
        }
        if(stream.security==='reality'){
          const r=stream.realitySettings;
          const bad=(k,...args)=>fail(['streamSettings','realitySettings',k],...args);
          if(!object(r))fail(['streamSettings','realitySettings'],'required');
          else{
            const k=server?'privateKey':r.password!=null?'password':'publicKey';
            if(!text(r[k])||!/^[\w-]{43}$/.test(r[k]))bad(k,'invalidInput','Base64URL · 32 B');
            if(server){
              if(!text(r.target??r.dest)&&!port(r.target??r.dest))bad('target','required');
              for(const field of ['shortIds','serverNames']){
                if(!Array.isArray(r[field])||!r[field].length)bad(field,'required','[]');
                else r[field].forEach((v,j)=>{if(field==='shortIds'?!shortId(v):!text(v))fail(['streamSettings','realitySettings',field,j],field==='shortIds'?'formatShort':'invalidInput');});
              }
            }else if(r.shortId!==undefined&&!shortId(r.shortId))bad('shortId','formatShort');
          }
        }
        const mode=stream.xhttpSettings?.mode;
        if(mode!==undefined&&!['','auto','packet-up','stream-up','stream-one'].includes(mode))fail(['streamSettings','xhttpSettings','mode'],'invalidInput','auto / packet-up / stream-up / stream-one');
      }
      // Share compatibility rules with the importer and export guard.
      const checks=inspectConfig({[section]:[entry]});
      const locations={legacyProxy:['proxySettings'],legacyMux:['mux'],legacyOutbound:['settings'],multiplexInvalid:['settings','multiplex'],encryptionInvalid:['settings',server?'decryption':'encryption'],publicPlain:['streamSettings','security'],incompatible:['streamSettings'],securityFields:['streamSettings'],unsafeTLS:['streamSettings','tlsSettings','allowInsecure'],unknownProtocol:[(server?inbound:outbound).includes(p)?'streamSettings':'protocol']};
      for(const key of checks.errors)if(!['shape','legacyOutbound'].includes(key))fail(locations[key]||[],key);
      for(const key of checks.warnings)fail(locations[key]||[],key,'',true);
    });
  }
  const {rules,balancers}=config.routing??{};
  for(const key of ['rules','balancers'])if(config.routing?.[key]!==undefined&&!Array.isArray(config.routing[key]))report(['routing',key],'shape','[]');
  const groups=new Set(Array.isArray(balancers)?balancers.map(b=>b?.tag):[]);
  if(Array.isArray(rules))rules.forEach((rule,i)=>{
    const at=['routing','rules',i];
    if(!object(rule))return report(at,'shape','{}');
    if(!text(rule.outboundTag)&&!text(rule.balancerTag))report([...at,'outboundTag'],'required','outboundTag / balancerTag');
    if(rule.outboundTag&&!tags.outbounds.has(rule.outboundTag)||rule.balancerTag&&!groups.has(rule.balancerTag))report([...at,rule.outboundTag&&!tags.outbounds.has(rule.outboundTag)?'outboundTag':'balancerTag'],'referenceTag');
    if(rule.inboundTag!==undefined){
      if(!Array.isArray(rule.inboundTag))report([...at,'inboundTag'],'shape','[]');
      else rule.inboundTag.forEach((v,j)=>{if(!text(v)||!tags.inbounds.has(v)&&v!==config.api?.tag&&v!==config.metrics?.tag)report([...at,'inboundTag',j],'referenceTag');});
    }
  });
}
