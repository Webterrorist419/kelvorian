import {readFile} from 'node:fs/promises';
import {escapeHTML as esc} from '../frontend/lib/json.js';
import {xraySEO} from './xray-seo.mjs';

// Each list follows the task rather than the order of cards in the catalogue.
const links = {
  qr: 'qr-reader svg-to-png watermark',
  convert: 'compress image-rotate svg-to-png',
  compress: 'convert remove-background download-time',
  password: 'random htpasswd qr',
  json: 'yaml-to-json json-to-csv csv-to-json',
  subnet: 'ip mtu bandwidth',
  dns: 'mx-lookup ssl ip',
  ssl: 'certificate-decoder dns nginx-generator',
  speedtest: 'ip dns download-time',
  ip: 'speedtest dns subnet',
  random: 'password csv-editor json',
  'xray-config': 'json ip speedtest',
  watermark: 'pdf-watermark compress image-rotate',
  'image-blur': 'pixelate image-rotate compress',
  'image-rotate': 'collage convert watermark',
  'svg-to-png': 'convert watermark compress',
  collage: 'image-rotate remove-background compress',
  gradient: 'css-shadow css-formatter svg-to-png',
  pixelate: 'image-blur convert compress',
  'qr-reader': 'qr ocr image-rotate',
  'remove-background': 'convert collage watermark',
  'pdf-watermark': 'pdf-numbering pdf-sign pdf-reorder',
  'pdf-numbering': 'pdf-reorder pdf-watermark pdf-to-text',
  'pdf-reorder': 'pdf-numbering pdf-sign pdf-watermark',
  'pdf-to-text': 'ocr markdown pdf-reorder',
  'pdf-sign': 'pdf-watermark pdf-reorder remove-background',
  ocr: 'pdf-to-text image-rotate convert',
  'csv-to-json': 'csv-editor json json-to-csv',
  'json-to-csv': 'csv-editor csv-to-json json',
  'csv-editor': 'csv-to-json json-to-csv sql-formatter',
  markdown: 'pdf-to-text meta-tags ocr',
  'sql-formatter': 'csv-editor json-to-csv json',
  'css-formatter': 'gradient css-shadow js-formatter',
  'js-formatter': 'json css-formatter yaml-to-json',
  'yaml-to-json': 'json json-to-csv js-formatter',
  'css-shadow': 'gradient css-formatter svg-to-png',
  cron: 'nginx-generator gitignore bandwidth',
  gitignore: 'yaml-to-json js-formatter markdown',
  robots: 'meta-tags nginx-generator ssl',
  'meta-tags': 'robots ssl markdown',
  csp: 'nginx-generator ssl meta-tags',
  htpasswd: 'nginx-generator password ssl',
  'nginx-generator': 'ssl htpasswd csp',
  'download-time': 'speedtest bandwidth raid-calculator',
  bandwidth: 'download-time speedtest video-storage',
  mtu: 'speedtest subnet ip',
  ports: 'ufw-generator nginx-generator dns',
  'ufw-generator': 'ports subnet ip',
  'spf-generator': 'dmarc-generator mx-lookup dns',
  'dmarc-generator': 'spf-generator email-headers dns',
  'email-headers': 'spf-generator dmarc-generator mx-lookup',
  'mx-lookup': 'dns spf-generator dmarc-generator',
  'certificate-decoder': 'ssl nginx-generator dns',
  'voltage-divider': 'circuit-calculator led-resistor battery-calculator',
  'led-resistor': 'voltage-divider circuit-calculator battery-calculator',
  'circuit-calculator': 'led-resistor voltage-divider battery-calculator',
  'battery-calculator': 'ups-calculator electricity-cost voltage-divider',
  'ups-calculator': 'battery-calculator electricity-cost raid-calculator',
  'electricity-cost': 'ups-calculator battery-calculator led-resistor',
  'raid-calculator': 'video-storage download-time bandwidth',
  'video-storage': 'audio-size raid-calculator bandwidth',
  'audio-size': 'video-storage download-time bandwidth',
  ppi: 'svg-to-png convert compress',
};

export function relatedTools(id,tools) {
  const others=links[id].split(' ').map(key=>tools.find(tool=>tool.id===key));
  if(others.some(t=>!t||t.id===id)||new Set(others).size!==3)throw Error('Invalid related tools for '+id);
  return others;
}

export async function localizedSEO(lang,locale,tools) {
  const copy=JSON.parse(await readFile(new URL('./seo/'+lang+'.json',import.meta.url),'utf8'));
  const check=(v,key)=>{
    if(typeof v!=='string'||!v.trim())throw Error('Missing translation: '+lang+'/'+key);
  };
  check(copy.exampleTitle,'exampleTitle');
  check(copy.aboutProcessing,'aboutProcessing');
  for(const key of ['title','intro','level','minimum','usable','failures','stripe','mirror','single','double','pairs','perPair','note','question','answer'])check(copy.raid[key],'raid/'+key);
  const xray=xraySEO(lang,locale);
  Object.assign(copy.pages['xray-config'],xray);
  for(const {id} of tools) {
    const row=copy.pages[id];
    for(const key of ['h1','guide','example'])check(row?.[key],id+'/'+key);
    if(!row.faq?.length)throw Error('Missing FAQ: '+lang+'/'+id);
    for(const [q,a] of row.faq){check(q,id+'/question');check(a,id+'/answer');}
    locale['tool.'+id+'.name']=row.h1;
    locale['tool.'+id+'.description']=row.description;
  }
  for(const page of ['home','about','privacy','terms',...tools.map(t=>t.id)]) {
    const row=copy.pages[page];
    check(row?.title,page+'/title');
    check(row.description,page+'/description');
    if(row.queries?.length<2)throw Error('Incomplete queries: '+lang+'/'+page);
    for(const query of row.queries)check(query,page+'/query');
  }
  return copy;
}

function raidTable(r) {
  // For a striped layout at least two disks are needed. The calculator
  // accepts one as a baseline. RAID 10 takes an even number of disks.
  const rows=[
    ['0',r.stripe,'2','N × S','0'],
    ['1',r.mirror,'2','S','N − 1'],
    ['5',r.single,'3','(N − 1) × S','1'],
    ['6',r.double,'4','(N − 2) × S','2'],
    ['10',r.pairs,'4, 6, 8, …','N × S / 2',r.perPair],
  ];
  return `<h3>${esc(r.title)}</h3><p>${esc(r.intro)}</p>
    <div class="raid-table" tabindex="0" role="region" aria-label="${esc(r.title)}">
    <table><thead><tr>${[r.level,r.minimum,r.usable,r.failures].map(t=>`<th scope="col">${esc(t)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(([level,mode,...cells])=>`<tr><th scope="row">RAID ${level} <br>${esc(mode)}</th>${cells.map((t,i)=>`<td data-label="${esc([r.minimum,r.usable,r.failures][i])}">${esc(t)}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p>${esc(r.note)}</p>`;
}

export function information(tool,l,copy) {
  const row=copy.pages[tool.id];
  const faq=[...row.faq];
  if(tool.id==='raid-calculator')faq.push([copy.raid.question,copy.raid.answer]);
  if(tool.id!=='xray-config')faq.push([l.faqPrivacyQ,l[tool.id==='speedtest'?'speedtest.privacy':tool.local?'faqLocalA':'faqNetworkA']],[l.faqFreeQ,l.faqFreeA]);
  return `<div><h2>${esc(l.how)}</h2><p>${esc(row.guide)}</p>
    <h3>${esc(copy.exampleTitle)}</h3><p>${esc(row.example)}</p>
    ${row.heading?`<h3>${esc(row.heading)}</h3><p>${esc(row.intro)}</p>`:''}
    ${tool.id==='ppi'?'<p><code>PPI = √(px₁² + px₂²) / in</code></p>':''}
    ${tool.id==='raid-calculator'?raidTable(copy.raid):''}</div>
    <div><h2>${esc(l.faq)}</h2>${faq.map(([q,a])=>`<details class="faq-item"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div>`;
}

export const regions={en:'US',ru:'RU',de:'DE',es:'ES',fr:'FR',pt:'BR',tr:'TR',pl:'PL',id:'ID',hi:'IN',it:'IT'};

export function structuredData({url,home,lang,title,description,tool,label,homeLabel}) {
  const site={'@type':'WebSite',name:'Kelvorian',url:home,'@id':home+'#website',inLanguage:lang};
  const page={'@type':'WebPage','@id':url+'#page',name:title,url,description,inLanguage:lang,isPartOf:{'@id':site['@id']}};
  const graph=[site,page];
  if(url!==home){
    const item=(position,name,item)=>({'@type':'ListItem',position,name,item});
    const breadcrumbs={'@type':'BreadcrumbList','@id':url+'#breadcrumbs',itemListElement:[item(1,homeLabel,home),item(2,label,url)]};
    graph.push(breadcrumbs);
    page.breadcrumb={'@id':breadcrumbs['@id']};
  }
  if(tool){
    const app={'@type':'WebApplication','@id':url+'#app',name:label,url,description,inLanguage:lang,
      applicationCategory:tool.category==='image'?'MultimediaApplication':tool.category==='security'?'SecurityApplication':'UtilitiesApplication',
      isAccessibleForFree:true,offers:{'@type':'Offer',price:'0',priceCurrency:'USD'}};
    graph.push(app);
    page.mainEntity={'@id':app['@id']};
  }
  return {'@context':'https://schema.org','@graph':graph};
}
