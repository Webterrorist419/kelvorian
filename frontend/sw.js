const CACHE='kelvorian-__VERSION__',PRECACHE=__PRECACHE__,DEFAULT_LANGUAGE=__DEFAULT_LANGUAGE__,LANGUAGES=__LANGUAGES__,LOCAL_TOOLS=__LOCAL_TOOLS__;
const homePath=lang=>lang===DEFAULT_LANGUAGE?'/':`/${lang}/`;
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(PRECACHE)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('kelvorian-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('message',event=>{
 if(event.data?.type!=='CACHE_LANGUAGE'||!LANGUAGES.includes(event.data.lang))return;
 const lang=event.data.lang,urls=[homePath(lang),...LOCAL_TOOLS.map(id=>`/${lang}/${id}/`)];
 event.waitUntil(caches.open(CACHE).then(async cache=>{
  const results=await Promise.allSettled(urls.map(async url=>{
   if(!await caches.match(url,{cacheName:CACHE}))await cache.add(url);
  }));
  event.source?.postMessage({type:'LANGUAGE_CACHED',lang,success:results.every(result=>result.status==='fulfilled'),version:CACHE});
 }));
});
self.addEventListener('fetch',event=>{
 const req=event.request,url=new URL(req.url);if(req.method!=='GET'||url.origin!==self.location.origin||['/api/','/admin','/_ads/','/media/ads/'].some(prefix=>url.pathname.startsWith(prefix))||url.search||url.hash)return;
 const publicAsset=url.pathname.startsWith('/assets/')||PRECACHE.includes(url.pathname);
 const parts=url.pathname.split('/').filter(Boolean),publicPage=url.pathname==='/'||(LANGUAGES.includes(parts[0])&&parts.length<=2);
 if(!publicAsset&&!publicPage)return;
 if(req.mode==='navigate'){event.respondWith(fetch(req).then(response=>{if(response.ok&&publicPage){const copy=response.clone();event.waitUntil(caches.open(CACHE).then(cache=>cache.put(req,copy)));}return response;}).catch(async()=>await caches.match(req)||await caches.match(homePath(LANGUAGES.includes(parts[0])?parts[0]:DEFAULT_LANGUAGE))||Response.error()));}
 else event.respondWith(caches.match(req).then(cached=>cached||fetch(req).then(response=>{if(response.ok&&publicAsset){const copy=response.clone();event.waitUntil(caches.open(CACHE).then(cache=>cache.put(req,copy)));}return response;})));
});
