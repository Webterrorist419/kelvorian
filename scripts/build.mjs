import {information,localizedSEO,regions,relatedTools,structuredData} from './seo.mjs';
import {build} from 'esbuild';
import {readFile,writeFile,mkdir,rm,cp,readdir} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {tools,languages,categories} from '../frontend/registry.js';
import {icon} from '../frontend/components/icons.js';
import {escapeHTML as esc} from '../frontend/lib/json.js';
import {adSlot} from '../frontend/components/ads.js';
import {adminPage} from '../frontend/admin/page.js';
import {equivalents} from '../frontend/extended/catalog.js';
import {prepareRuntime} from './runtime-assets.mjs';
const root=process.cwd(),out=path.resolve(root,'dist');
if(path.dirname(out)!==root||path.basename(out)!=='dist')throw Error('Unsafe output directory');
const config=JSON.parse(await readFile(process.env.KELVORIAN_CONFIG||'site.config.json','utf8'));
const origin=new URL(config.origin);if(!['http:','https:'].includes(origin.protocol)||origin.pathname!=='/'||origin.search||origin.hash)throw Error('origin must be an HTTP(S) origin');
const base=origin.origin;
if(!languages[config.defaultLanguage])throw Error('Unknown default language');
if(config.feedbackUrl&&!/^https:\/\//.test(config.feedbackUrl))throw Error('feedbackUrl must use HTTPS');
const locales={};for(const lang of Object.keys(languages))locales[lang]=JSON.parse(await readFile(`frontend/locales/${lang}.json`,'utf8'));
const keys=Object.keys(locales.en).sort().join(',');for(const [lang,locale]of Object.entries(locales))if(Object.keys(locale).sort().join(',')!==keys||Object.values(locale).some(v=>typeof v!=='string'||!v.trim()))throw Error(`Incomplete locale: ${lang}`);
const seo={};
for(const [lang,l] of Object.entries(locales))seo[lang]=await localizedSEO(lang,l,tools);
await rm(out,{recursive:true,force:true});await mkdir(path.join(out,'assets/fonts'),{recursive:true});
const entries={admin:'frontend/admin/main.js',main:'frontend/main.js',boot:'frontend/boot.js',styles:'frontend/styles/site.css',
  adminStyles:'frontend/styles/admin-site.css',extraStyles:'frontend/styles/extended.css',
  xrayStyles:'frontend/styles/xray.css',speedStyles:'frontend/styles/speedtest.css',
  'image-worker':'frontend/tools/image-worker.js','extended-worker':'frontend/tools/extended-worker.js',...Object.fromEntries(tools.map(tool=>[tool.id,`frontend/tools/${tool.id}.js`]))};
const built=await build({entryPoints:entries,outdir:'dist/assets',bundle:true,splitting:true,format:'esm',target:['es2022'],minify:true,external:['/assets/*'],entryNames:'[name]-[hash]',chunkNames:'shared/[name]-[hash]',metafile:true,legalComments:'linked',logLevel:'warning'});
const assets={};for(const [file,info]of Object.entries(built.metafile.outputs)){if(info.entryPoint){const entry=Object.entries(entries).find(([,v])=>v===info.entryPoint);if(entry)assets[entry[0]]='/'+file.replaceAll('\\','/').replace(/^dist\//,'');}}
for(const subset of ['latin','latin-ext','cyrillic'])await cp(`node_modules/@fontsource-variable/inter/files/inter-${subset}-wght-normal.woff2`,path.join(out,`assets/fonts/inter-${subset}.woff2`));
await cp('frontend/assets/favicon.svg',path.join(out,'favicon.svg'));
for(const size of [192,512])await cp(`frontend/assets/icon-${size}.png`,path.join(out,`icon-${size}.png`));
await cp('node_modules/@fontsource-variable/inter/LICENSE',path.join(out,'assets/fonts/OFL.txt'));
await cp('THIRD_PARTY.md',path.join(out,'THIRD_PARTY.txt'));
await cp('frontend/assets/licenses',path.join(out,'assets/licenses'),{recursive:true});
await cp('node_modules/fflate/LICENSE',path.join(out,'assets/licenses/fflate.txt'));
for(const name of ['curves','hashes','post-quantum'])await cp(`node_modules/@noble/${name}/LICENSE`,path.join(out,`assets/licenses/noble-${name}.txt`));
for(const name of ['gifenc','utif','pako'])await cp(`node_modules/${name}/LICENSE${name==='gifenc'?'.md':''}`,path.join(out,`assets/licenses/${name}.txt`));
const runtime=await prepareRuntime(out);
const homePath=lang=>lang===config.defaultLanguage?'/':`/${lang}/`;
const route=(lang,page)=>page==='home'?homePath(lang):`/${lang}/${page}/`;
function brand(lang){return `<a class="brand" href="${homePath(lang)}" aria-label="Kelvorian · ${esc(locales[lang].home)}"><span class="brand-mark">${icon('logo')}</span><span>kelvorian<span aria-hidden="true">.</span></span></a>`;}
function card(tool,l,lang){
 const description=l[`tool.${tool.id}.description`];
 const short=description.match(/^.{32,110}?[.?!।](?= |$)/u)?.[0]||description;
 return `<a class="tool-card" href="/${lang}/${tool.id}/" data-tool="${tool.id}" data-category="${tool.category}" data-search="${esc([l[`tool.${tool.id}.name`],l[`tool.${tool.id}.description`],l[tool.category],tool.tags].join(' '))}"><div class="card-top"><span class="tool-icon">${icon(tool.icon)}</span><span class="category-label">${esc(l[tool.category])}</span></div><h3>${esc(l[`tool.${tool.id}.name`])}</h3><p>${esc(short)}</p><div class="card-bottom">${icon(tool.local?'lock':'globe')}<span>${esc(l[tool.local?'local':'online'])}</span></div></a>`;}
function clientLocale(l,tool){
 if(!tool)return {};
 if(tool.id==='speedtest'){
   const keys=new Set(['offline','rateLimit','timeout','apiError','invalidInput','copied','copyFailed']);
   return Object.fromEntries(Object.entries(l).filter(([key])=>keys.has(key)||key.startsWith('speedtest.')));
 }
 return Object.fromEntries(Object.entries(l).filter(([key])=>!key.startsWith('legal')&&!key.startsWith('faq')&&!key.startsWith('tool.')&&(tool?.id==='speedtest'||!key.startsWith('speedtest.'))&&(tool?.extra||tool?.id==='xray-config'&&['x.up','x.down'].includes(key)||!key.startsWith('x.'))&&(tool?.id==='xray-config'||!key.startsWith('xray.'))));}
function layout({lang,page,title,description,content,tool=null,noindex=false}){
 const l=locales[lang],url=base+route(lang,page),isRoot=page==='home'&&lang===config.defaultLanguage;
 const fullTitle=title+(tool?.id==='xray-config'?' — ':' · ')+'Kelvorian';
 const label=tool?l[`tool.${tool.id}.name`]:l[page];
 const schema=structuredData({url,home:base+homePath(lang),lang,title:fullTitle,description,tool,label,homeLabel:tool?l.back:l.home});
 const css=tool?.extra?assets.extraStyles:tool?.id==='xray-config'?assets.xrayStyles:tool?.id==='speedtest'?assets.speedStyles:null;
 const alternates=[...Object.keys(languages),'x-default'].map(code=>{
   const href=base+route(code==='x-default'?config.defaultLanguage:code,page);
   return `<link rel="alternate" hreflang="${code}" href="${href}">`;
 }).join('');
 const signals=noindex?'<meta name="robots" content="noindex,follow">':
   `<link rel="canonical" href="${url}">${alternates}<meta property="og:type" content="website"><meta property="og:site_name" content="Kelvorian"><meta property="og:title" content="${esc(fullTitle)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${url}"><meta property="og:image" content="${base}/icon-512.png"><meta property="og:locale" content="${lang}_${regions[lang]}"><meta name="twitter:card" content="summary">`;
 const json=value=>JSON.stringify(value).replaceAll('<','\\u003c');
 const webmaster=Object.entries(config.webmaster).map(([k,v])=>v?`<meta name="${{google:'google-site-verification',bing:'msvalidate.01',yandex:'yandex-verification'}[k]}" content="${esc(v)}">`:'').join('');
 return `<!doctype html><html lang="${lang}" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${esc(fullTitle)}</title><meta name="description" content="${esc(description)}"><meta name="theme-color" content="#0b0b0b"><meta name="color-scheme" content="light dark">${webmaster}${signals}<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/icon-192.png"><link rel="manifest" href="${isRoot?'/manifest.webmanifest':'/'+lang+'/manifest.webmanifest'}"><link rel="preload" href="/assets/fonts/inter-${lang==='ru'?'cyrillic':'latin'}.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="${assets.styles}">${css?`<link rel="stylesheet" href="${css}">`:''}<script src="${assets.boot}"></script>${noindex?'':`<script type="application/ld+json">${json(schema)}</script>`}</head><body data-page="${page}"${tool?` data-tool="${tool.id}"`:''}><a class="skip-link" href="#main">${esc(l.content)}</a><header class="site-header"><div class="container header-inner">${brand(lang)}<nav class="header-nav" aria-label="${esc(l.tools)}"><a class="${page==='home'||tool?'active':''}" href="${homePath(lang)}#tools">${esc(l.tools)}</a><a href="/${lang}/about/">${esc(l.about)}</a></nav><div class="header-controls"><label class="compact-select theme-picker"><span id="theme-icon">${icon('moon')}</span><span class="sr-only">${esc(l.theme)}</span><select id="theme-select" aria-label="${esc(l.theme)}">${['system','dark','light'].map(k=>`<option value="${k}">${esc(l[k])}</option>`).join('')}</select></label><label class="compact-select">${icon('globe')}<span class="sr-only">${esc(l.language)}</span><select id="language-select" aria-label="${esc(l.language)}">${Object.entries(languages).map(([code,name])=>`<option value="${code}" lang="${code}"${lang===code?' selected':''}>${name}</option>`).join('')}</select></label></div></div></header><div id="offline-banner" class="offline-banner" role="status" hidden>${esc(l.offline)}</div><div class="container">${adSlot(lang,'header')}</div><main id="main" class="container">${content}</main><div class="container">${adSlot(lang,'footer')}</div><footer class="site-footer"><div class="container"><div class="footer-inner"><div class="footer-brand">${brand(lang)}<p>${esc(l.footerText)}</p></div><nav class="footer-links" aria-label="${esc(l.about)}"><a href="/${lang}/about/">${esc(l.about)}</a><a href="/${lang}/privacy/">${esc(l.privacy)}</a><a href="/${lang}/terms/">${esc(l.terms)}</a>${config.feedbackUrl?`<a href="${esc(config.feedbackUrl)}" rel="noopener noreferrer">${esc(l.contact)}</a>`:''}</nav></div><div class="copyright">© ${new Date().getUTCFullYear()} Kelvorian. ${esc(l.slogan)}</div></div></footer><div id="toast" class="toast" role="status" aria-live="polite"></div><script type="application/json" id="page-data">${json({lang,page,locale:clientLocale(l,tool),defaultLanguage:config.defaultLanguage,worker:tool?.category==='image'?assets['image-worker']:undefined,workers:tool?.extra?{extended:assets['extended-worker']}:undefined,runtime:tool?.extra?runtime:undefined})}</script><script type="module" src="${assets.main}"></script>${tool?`<script type="module" src="${assets[tool.id]}"></script>`:''}</body></html>`;
}
function home(lang){const l=locales[lang];return `<section class="hero"><p class="eyebrow">${icon('grid')}${esc(l.eyebrow)}</p><h1>${esc(l.hero1.trimEnd())} <span>${esc(l.hero2)}</span></h1><p class="hero-description">${esc(l.heroText)}</p><div class="hero-promises"><span>${icon('check')}${esc(l.free)}</span><span>${icon('lock')}${esc(l.private)}</span><span>${icon('bolt')}${esc(l.instant)}</span></div><div class="search-wrap">${icon('search')}<label for="tool-search" class="sr-only">${esc(l.search)}</label><input id="tool-search" type="search" placeholder="${esc(l.search)}" autocomplete="off" spellcheck="false"><kbd aria-hidden="true">/</kbd></div></section><section id="tools" class="catalog" aria-labelledby="catalog-title"><div class="catalog-heading"><h2 id="catalog-title">${esc(l.allTools)}</h2><p>${esc(l.tools)}: <strong id="visible-count">${tools.length}</strong> · ${esc(l.available)}</p></div><div class="category-tabs" role="group" aria-label="${esc(l.tools)}">${categories.map(c=>`<button data-category-filter="${c}" type="button" aria-pressed="${c==='all'}">${esc(l[c])}</button>`).join('')}</div><div class="tools-grid">${tools.map(tool=>card(tool,l,lang)).join('')}</div><p id="search-empty" class="empty-state" role="status" hidden>${esc(l.noResults)}</p></section>${adSlot(lang,'categories')}<section class="features" aria-label="${esc(l.about)}">${[['lock','privacy'],['bolt','speed'],['check','free']].map(([i,k])=>`<article class="feature">${icon(i)}<h2>${esc(l[k+'Title'])}</h2><p>${esc(l[k+'Text'])}</p></article>`).join('')}</section><div class="pwa-install"><button type="button" class="button secondary" data-install hidden>${icon('download')}${esc(l.install)}</button></div>`;}
async function writePage(lang,page,content,{tool=null,noindex=false}={}){
 const l=locales[lang];
 const {title,description}=noindex?{title:l.notFound,description:l.notFoundText}:seo[lang].pages[page];
 const dir=path.join(out,lang,page==='home'?'':page);await mkdir(dir,{recursive:true});const html=layout({lang,page,title,description,content,tool,noindex});await writeFile(path.join(dir,'index.html'),html);return html;
}
const modules={};for(const tool of tools)modules[tool.id]=await import(`../frontend/tools/${tool.id}.js`);
for(const [lang,l]of Object.entries(locales)){
 const html=await writePage(lang,'home',home(lang));
 if(lang===config.defaultLanguage)await writeFile(path.join(out,'index.html'),html);
 for(const tool of tools){
   const related=relatedTools(tool.id,tools);
   const content=`<nav class="breadcrumbs" aria-label="${esc(l.home)}"><a href="${homePath(lang)}">${esc(l.back)}</a><span>/</span>${esc(l[`tool.${tool.id}.name`])}</nav><header class="tool-header"><div class="tool-icon">${icon(tool.icon)}</div><div><h1>${esc(l[`tool.${tool.id}.name`])}</h1><p>${esc(l[`tool.${tool.id}.description`])}</p><div class="tool-tags"><span class="tiny-tag">${icon(tool.local?'lock':'globe')}${esc(l[tool.local?'local':'online'])}</span><span class="tiny-tag">${esc(l.free)}</span></div></div></header><div class="tool-workspace${tool.id==='ip'?' single':''}">${modules[tool.id].render(l)}</div>${adSlot(lang,'results')}<section class="tool-information">${information(tool,l,seo[lang])}${adSlot(lang,'sidebar')}</section><section class="related"><h2>${esc(l.related)}</h2><div class="tools-grid">${related.map(item=>card(item,l,lang)).join('')}</div></section>`;
   await writePage(lang,tool.id,content,{tool});
 }
 for(const page of ['about','privacy','terms']){const prefix='legal'+{about:'About',privacy:'Privacy',terms:'Terms'}[page];await writePage(lang,page,`<nav class="breadcrumbs"><a href="${homePath(lang)}">${esc(l.home)}</a><span>/</span>${esc(l[page])}</nav><article class="legal"><h1>${esc(l[page])}</h1>${[1,2,3].filter(i=>l[prefix+i]).map(i=>`<p>${esc(page==='about'&&i===2?seo[lang].aboutProcessing:l[prefix+i])}</p>`).join('')}${page==='privacy'?`<p>${esc(l['x.analyticsPrivacy'])}</p><p><a href="https://db-ip.com" rel="noopener noreferrer">IP Geolocation by DB-IP</a></p>`:''}${config.feedbackUrl?`<a class="button secondary" href="${esc(config.feedbackUrl)}">${esc(l.contact)}</a>`:''}</article>`);}
 const notFound=await writePage(lang,'404',`<section class="not-found"><p class="error-code">404</p><h1>${esc(l.notFound)}</h1><p>${esc(l.notFoundText)}</p><a class="button primary" href="${homePath(lang)}">${esc(l.home)}</a></section>`,{noindex:true});if(lang===config.defaultLanguage)await writeFile(path.join(out,'404.html'),notFound);
}
const pages=['home',...tools.map(t=>t.id),'about','privacy','terms'];
await writeFile(path.join(out,'sitemap.xml'),`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${Object.keys(languages).flatMap(lang=>pages.map(page=>`<url><loc>${base+route(lang,page)}</loc>${Object.keys(languages).map(code=>`<xhtml:link rel="alternate" hreflang="${code}" href="${base+route(code,page)}"/>`).join('')}<xhtml:link rel="alternate" hreflang="x-default" href="${base+route(config.defaultLanguage,page)}"/></url>`)).join('')}</urlset>`);
await writeFile(path.join(out,'robots.txt'),`User-agent: *\nDisallow: /api/\nDisallow: /admin/\nDisallow: /_ads/\nAllow: /\nSitemap: ${base}/sitemap.xml\n`);
await writeFile(path.join(out,'catalog.json'),JSON.stringify({tools,languages,equivalents},null,2));
const baseManifest={id:'/',name:'Kelvorian',short_name:'Kelvorian',lang:config.defaultLanguage,description:locales[config.defaultLanguage].slogan,start_url:'/',scope:'/',display:'standalone',background_color:'#0b0b0b',theme_color:'#0b0b0b',icons:[192,512].map(size=>({src:`/icon-${size}.png`,sizes:`${size}x${size}`,type:'image/png',purpose:'any maskable'}))};
await writeFile(path.join(out,'manifest.webmanifest'),JSON.stringify(baseManifest));
for(const [lang,locale] of Object.entries(locales)){
 await writeFile(path.join(out,lang,'manifest.webmanifest'),JSON.stringify({...baseManifest,lang,description:locale.slogan,start_url:homePath(lang)}));
}
for(const login of [false,true]){const dir=path.join(out,'admin',login?'login':'');await mkdir(dir,{recursive:true});await writeFile(path.join(dir,'index.html'),adminPage({...assets,styles:assets.adminStyles},login));}
async function walk(dir){return (await Promise.all((await readdir(dir,{withFileTypes:true})).map(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]))).flat();}
const assetFiles=(await walk(path.join(out,'assets'))).filter(f=>!f.endsWith('.txt')).map(f=>'/'+path.relative(out,f).replaceAll('\\','/'));
const revision=createHash('sha256');for(const file of await walk(out))revision.update(await readFile(file));const version=revision.digest('hex').slice(0,16);
const eager=new Set();function includeAsset(file){if(eager.has('/'+file.replace(/^dist\//,'')))return;eager.add('/'+file.replace(/^dist\//,''));for(const item of built.metafile.outputs[file]?.imports||[])if(item.kind!=='dynamic-import'&&built.metafile.outputs[item.path])includeAsset(item.path);}for(const [file,info]of Object.entries(built.metafile.outputs))if(info.entryPoint&&(!file.includes('extended-worker-')&&['frontend/main.js','frontend/boot.js','frontend/styles/site.css','frontend/styles/extended.css','frontend/styles/xray.css','frontend/tools/image-worker.js',...tools.filter(tool=>!tool.extra).map(tool=>'frontend/tools/'+tool.id+'.js')].includes(info.entryPoint)))includeAsset(file);
const eagerFiles=assetFiles.filter(file=>eager.has(file)||file.startsWith('/assets/fonts/'));
const precache=[...eagerFiles,'/favicon.svg','/icon-192.png','/icon-512.png','/manifest.webmanifest',...Object.keys(languages).map(lang=>'/'+lang+'/manifest.webmanifest'),'/',...tools.filter(t=>t.local).map(t=>`/${config.defaultLanguage}/${t.id}/`)];
const sw=(await readFile('frontend/sw.js','utf8')).replace('__VERSION__',version).replace('__PRECACHE__',JSON.stringify(precache)).replace('__DEFAULT_LANGUAGE__',JSON.stringify(config.defaultLanguage)).replace('__LANGUAGES__',JSON.stringify(Object.keys(languages))).replace('__LOCAL_TOOLS__',JSON.stringify(tools.filter(t=>t.local).map(t=>t.id)));
await writeFile(path.join(out,'sw.js'),sw);await writeFile(path.join(out,'build-info.json'),JSON.stringify({version,tools:tools.length,languages:Object.keys(languages),defaultLanguage:config.defaultLanguage,origin:base},null,2));
console.log(`Kelvorian built: ${tools.length} tools × ${Object.keys(languages).length} languages; ${pages.length*Object.keys(languages).length} indexable pages. Version ${version}`);
