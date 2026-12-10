import {calculateSubnet} from '../lib/subnet.js';
import {escapeHTML} from '../lib/json.js';
import {number} from './calculators.js';
const bad=()=>{throw Error('invalidInput');};
const lines=value=>String(value||'').split(/[\n,]+/).map(x=>x.trim()).filter(Boolean);
const color=value=>/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(value)?value:bad();
export function domain(value){
  value=String(value||'').trim();if(!value||/[\s/:@?#\\;"'$`{}]/.test(value))bad();
  let host;try{host=new URL('https://'+value).hostname;}catch{bad();}
  if(host.length>253||!host.includes('.')||host.split('.').some(x=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(x))||/^\d+(?:\.\d+)+$/.test(host))bad();
  return host;
}
function httpURL(value){let url;try{url=new URL(value);}catch{bad();}if(!['http:','https:'].includes(url.protocol)||url.username||url.password||/[\r\n]/.test(value))bad();return url.href;}
const IGNORE={Windows:['Thumbs.db','Desktop.ini','$RECYCLE.BIN/'],macOS:['.DS_Store','._*','.Spotlight-V100/'],Linux:['*~','.Trash-*/','.nfs*'],Node:['node_modules/','npm-debug.log*','dist/','.env'],Python:['__pycache__/','*.py[cod]','.venv/','.pytest_cache/','.env'],Go:['*.test','*.out','vendor/'],Rust:['target/','**/*.rs.bk'],Java:['*.class','target/','.gradle/','build/'],DotNet:['bin/','obj/','*.user','packages/'],VSCode:['.vscode/*','!.vscode/extensions.json'],JetBrains:['.idea/','*.iml']};
export function generate(tool,d){
  switch(tool){
    case 'gradient':{
      const stops=String(d.stops).split('\n').filter(x=>x.trim()).map(row=>{const pair=row.trim().split(/\s+/);if(pair.length!==2)bad();return [color(pair[0]),number(pair[1],{min:0,max:100})];});
      if(stops.length<2||stops.length>30)bad();stops.sort((a,b)=>a[1]-b[1]);const list=stops.map(([c,p])=>c+' '+p+'%').join(', ');
      const css=d.mode==='linear'?`linear-gradient(${number(d.angle)}deg, ${list})`:d.mode==='radial'?`radial-gradient(circle at ${number(d.centerX,{min:0,max:100})}% ${number(d.centerY,{min:0,max:100})}%, ${list})`:bad();
      return {text:'background: '+css+';',preview:{background:css}};
    }
    case 'css-shadow':{
      const layers=String(d.layers).trim().split('\n').filter(Boolean).map(row=>{
        const p=row.trim().split(/\s+/);if(p.length!==5)bad();const values=p.slice(0,4).map((v,i)=>number(v,{min:i===2?0:-1000,max:1000}));
        return (d.kind==='box'&&d.inset?'inset ':'')+values.slice(0,d.kind==='text'?3:4).map(v=>v+'px').join(' ')+' '+color(p[4]);
      });if(!layers.length||layers.length>20||!['box','text'].includes(d.kind))bad();
      return {text:(d.kind==='box'?'box-shadow':'text-shadow')+': '+layers.join(', ')+';',preview:{[d.kind==='box'?'boxShadow':'textShadow']:layers.join(', ')}};
    }
    case 'gitignore':{
      const selected=Array.isArray(d.templates)?d.templates:[d.templates];if(!selected.length||selected.some(k=>!IGNORE[k]))bad();
      return {text:[...new Set(selected.flatMap(k=>IGNORE[k]))].join('\n')+'\n'};
    }
    case 'robots':{
      if(!/^[\w*./-]{1,100}$/.test(d.agent))bad();const rules=[];
      for(const [key,label]of [['allow','Allow'],['disallow','Disallow']])for(const path of String(d[key]||'').split('\n').filter(Boolean)){if(!/^\/[^\s#]*$/.test(path))bad();rules.push(label+': '+path);}
      return {text:'User-agent: '+d.agent+'\n'+rules.join('\n')+'\n'+(d.sitemap?'Sitemap: '+httpURL(d.sitemap)+'\n':'')};
    }
    case 'meta-tags':{
      if(!d.title?.trim()||d.title.length>300||d.description.length>2000)bad();const url=httpURL(d.canonical),image=d.imageURL?httpURL(d.imageURL):'';
      const values=[['og:type','website'],['og:title',d.title],['og:description',d.description],['og:url',url],['og:site_name',d.siteName],...(image?[['og:image',image]]:[])];
      const text=`<title>${escapeHTML(d.title)}</title>\n<meta name="description" content="${escapeHTML(d.description)}">\n<link rel="canonical" href="${escapeHTML(url)}">\n`+values.map(([key,value])=>`<meta property="${key}" content="${escapeHTML(value)}">`).join('\n')+`\n<meta name="twitter:card" content="${image?'summary_large_image':'summary'}">\n<meta name="twitter:title" content="${escapeHTML(d.title)}">\n<meta name="twitter:description" content="${escapeHTML(d.description)}">`;
      return {text,social:{title:d.title,description:d.description,host:new URL(url).hostname}};
    }
    case 'csp':{
      const directives=[['default-src','defaultSrc'],['script-src','scriptSrc'],['style-src','styleSrc'],['img-src','imgSrc'],['connect-src','connectSrc'],['object-src','objectSrc'],['frame-ancestors','frameAncestors']];
      let risky=false;const entries=directives.map(([name,key])=>{const value=String(d[key]||'').trim();if(!value||/[;\r\n\\]/.test(value)||value.length>1500)bad();for(const item of value.split(/\s+/)){if(!/^(?:'(?:self|none|unsafe-inline|unsafe-eval|wasm-unsafe-eval|strict-dynamic|report-sample|nonce-[A-Za-z0-9+/=]+|sha(?:256|384|512)-[A-Za-z0-9+/=]+)'|\*|[a-z][a-z\d+.-]*:|(?:https?:\/\/)?(?:\*\.)?[\w.-]+(?::(?:\d{1,5}|\*))?(?:\/[^\s;]*)?)$/i.test(item))bad();if(["'unsafe-inline'","'unsafe-eval'"].includes(item))risky=true;}if(value.includes("'none'")&&value!=="'none'")bad();return name+' '+value;});
      return {text:'Content-Security-Policy: '+entries.join('; '),warning:risky?'cspRisk':''};
    }
    case 'nginx-generator':{
      const host=domain(d.domain),path=value=>{if(typeof value!=='string'||!value.startsWith('/')||/[\r\n\x00]/.test(value))bad();return JSON.stringify(value);};
      if(!['static','proxy','redirect'].includes(d.template))bad();
      const redirect=`server {\n    listen 80;\n    listen [::]:80;\n    server_name ${host};\n    return 301 https://${host}$request_uri;\n}\n`;
      if(d.template==='redirect')return {text:redirect};
      let location;if(d.template==='proxy'){
        const upstream=httpURL(d.upstream);if(/[;{}$\s]/.test(upstream))bad();
        location=`proxy_pass ${upstream};\n        proxy_set_header Host $host;\n        proxy_set_header X-Real-IP $remote_addr;\n        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n        proxy_set_header X-Forwarded-Proto $scheme;`;
      }else location='try_files $uri $uri/ =404;';
      return {text:redirect+`server {\n    listen 443 ssl;\n    listen [::]:443 ssl;\n    server_name ${host};\n    ssl_certificate ${path(d.certificate)};\n    ssl_certificate_key ${path(d.privateKey)};\n    ssl_protocols TLSv1.2 TLSv1.3;\n    root ${path(d.root)};\n    index index.html;\n    location / {\n        ${location}\n    }\n}\n`};
    }
    case 'ufw-generator':{
      if(!['allow','deny','reject'].includes(d.action)||!['tcp','udp'].includes(d.protocol))bad();const p=String(d.port).split(':');if(p.length>2)bad();const start=number(p[0],{min:1,max:65535,integer:true});const end=p[1]?number(p[1],{min:start,max:65535,integer:true}):start;
      const source=d.source?calculateSubnet(d.source).cidr:'any';return {text:`sudo ufw ${d.action} from ${source} to any port ${start===end?start:start+':'+end} proto ${d.protocol}`};
    }
    case 'spf-generator':{
      const records=['v=spf1'];for(const [key,version]of [['ip4',4],['ip6',6]])for(const value of lines(d[key])){const ip=calculateSubnet(value);if(ip.version!==version)bad();records.push(key+':'+(value.includes('/')?ip.cidr:ip.address));}
      const includes=lines(d.include);for(const name of includes)records.push('include:'+domain(name));if(d.a)records.push('a');if(d.mx)records.push('mx');if(!['-all','~all','?all'].includes(d.policy))bad();records.push(d.policy);
      return {text:records.join(' '),rows:[{key:'x.directLookups',value:includes.length+(d.a?1:0)+(d.mx?1:0),unit:''}],warning:'spfWarning'};
    }
    case 'dmarc-generator':{
      const host=domain(d.domain);if(!['none','quarantine','reject'].includes(d.policy)||!['none','quarantine','reject'].includes(d.subPolicy)||!['r','s'].includes(d.adkim)||!['r','s'].includes(d.aspf))bad();
      const tags=['v=DMARC1','p='+d.policy,'sp='+d.subPolicy,'pct='+number(d.pct,{min:0,max:100,integer:true}),'adkim='+d.adkim,'aspf='+d.aspf];
      for(const key of ['rua','ruf'])if(d[key])tags.push(key+'='+lines(d[key]).map(email=>{const parts=email.split('@');if(parts.length!==2||!/^[-\w.!#$%&'*+/=?^`{|}~]+$/.test(parts[0]))bad();return 'mailto:'+parts[0]+'@'+domain(parts[1]);}).join(','));
      return {text:'_dmarc.'+host+' TXT "'+tags.join('; ')+'"'};
    }
    default:bad();
  }
}

export function parseHeaders(text){
  if(text.length>200000)throw Error('resourceLimit');const headers=[];
  for(const line of text.replace(/\r\n/g,'\n').split('\n')){if(!line)break;if(/^[ \t]/.test(line)&&headers.length)headers.at(-1).value+=' '+line.trim();else{const match=line.match(/^([\w-]+):\s*(.*)$/);if(!match)bad();headers.push({name:match[1],value:match[2]});}}
  const selected=headers.filter(h=>['received','authentication-results','from','return-path'].includes(h.name.toLowerCase()));
  const received=selected.filter(h=>h.name.toLowerCase()==='received');
  const dates=received.map(h=>Date.parse(h.value.slice(h.value.lastIndexOf(';')+1)));
  return {rows:selected.map(h=>({key:h.name,value:h.value,raw:true})),delays:dates.slice(0,-1).map((date,i)=>({key:'x.delay',value:Number.isFinite(date)&&Number.isFinite(dates[i+1])?(date-dates[i+1])/1000:'—',unit:'s'}))};
}

export const ports=[
 [20,'tcp','FTP-data'],[21,'tcp','FTP'],[22,'tcp','SSH'],[23,'tcp','Telnet'],[25,'tcp','SMTP'],[53,'tcp/udp','DNS'],[67,'udp','DHCP-server'],[68,'udp','DHCP-client'],[69,'udp','TFTP'],[80,'tcp','HTTP'],[110,'tcp','POP3'],[123,'udp','NTP'],[135,'tcp/udp','MS-RPC'],[137,'udp','NetBIOS-NS'],[139,'tcp','NetBIOS'],[143,'tcp','IMAP'],[161,'udp','SNMP'],[162,'udp','SNMP-trap'],[179,'tcp','BGP'],[389,'tcp/udp','LDAP'],[443,'tcp','HTTPS'],[443,'udp','QUIC / HTTP3'],[445,'tcp','SMB'],[465,'tcp','SMTPS'],[500,'udp','IKE'],[514,'udp','Syslog'],[587,'tcp','SMTP Submission'],[636,'tcp','LDAPS'],[853,'tcp','DNS over TLS'],[993,'tcp','IMAPS'],[995,'tcp','POP3S'],[1194,'tcp/udp','OpenVPN'],[1433,'tcp','MS-SQL'],[1701,'udp','L2TP'],[1723,'tcp','PPTP'],[1883,'tcp','MQTT'],[2049,'tcp/udp','NFS'],[3306,'tcp','MySQL'],[3389,'tcp/udp','RDP'],[4500,'udp','IPsec NAT-T'],[5060,'tcp/udp','SIP'],[5222,'tcp','XMPP'],[5432,'tcp','PostgreSQL'],[5672,'tcp','AMQP'],[5900,'tcp','VNC'],[6379,'tcp','Redis'],[6443,'tcp','Kubernetes API'],[8080,'tcp','HTTP-alt'],[8443,'tcp','HTTPS-alt'],[8883,'tcp','MQTTS'],[9092,'tcp','Kafka'],[9200,'tcp','Elasticsearch'],[11211,'tcp/udp','Memcached'],[27017,'tcp','MongoDB'],[51820,'udp','WireGuard'],
];
