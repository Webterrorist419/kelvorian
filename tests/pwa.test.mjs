import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function worker(){
 const handlers={},entries=new Map(),added=[],deleted=[];
 const key=req=>typeof req==='string'?new URL(req,'https://kelvorian.test').href:req.url;
 const cache={async addAll(urls){for(const url of urls){added.push(url);entries.set(key(url),new Response('cached:'+url));}},async add(url){await this.addAll([url]);},async put(req,res){entries.set(key(req),res);}};
 const self={location:new URL('https://kelvorian.test'),addEventListener:(event,fn)=>handlers[event]=fn,async skipWaiting(){},clients:{async claim(){}}};
 const caches={async open(){return cache;},async match(req){return entries.get(key(req))?.clone();},async keys(){return ['kelvorian-obsolete','unrelated-cache'];},async delete(name){deleted.push(name);}};
 const context=vm.createContext({self,caches,URL,Response,fetch:async()=>{throw Error('offline');},Promise});
 vm.runInContext(readFileSync('dist/sw.js','utf8'),context);
 const event=(name,args={})=>{let response;const waiting=[];handlers[name]({...args,waitUntil:p=>waiting.push(p),respondWith:p=>response=p});return {get response(){return response;},done:()=>Promise.all(waiting)};};
 return {event,entries,added,deleted,key};
}
test('service worker precaches static assets and local tools, never API responses',async()=>{
 const sw=worker();await sw.event('install').done();assert.ok(sw.added.includes('/en/qr/'));assert.ok(sw.added.some(v=>v.endsWith('.woff2')));assert.ok(!sw.added.some(v=>v.includes('/api/')));
 const api=sw.event('fetch',{request:new Request('https://kelvorian.test/api/ip')});assert.equal(api.response,undefined);
});
test('the default homepage works offline at its canonical URL',async()=>{
 const sw=worker();await sw.event('install').done();
 assert.ok(sw.added.includes('/'));assert.ok(!sw.added.includes('/en/'));
 for(const path of ['/','/en/','/en/about/']){
  const request={url:'https://kelvorian.test'+path,method:'GET',mode:'navigate'};
  assert.equal(await (await sw.event('fetch',{request}).response).text(),'cached:/');
 }
});
test('offline navigation returns the cached localized tool',async()=>{
 const sw=worker(),messages=[];await sw.event('message',{data:{type:'CACHE_LANGUAGE',lang:'ru'},source:{postMessage:value=>messages.push(value)}}).done();
 assert.equal(messages[0].type,'LANGUAGE_CACHED');assert.equal(messages[0].lang,'ru');assert.equal(messages[0].success,true);
 const request={url:'https://kelvorian.test/ru/password/',method:'GET',mode:'navigate'};
 const event=sw.event('fetch',{request});assert.equal(await (await event.response).text(),'cached:/ru/password/');
 const privateRequest=sw.event('fetch',{request:new Request('https://kelvorian.test/ru/?input=private')});assert.equal(privateRequest.response,undefined);
});
test('administrator pages, sessions, ads and uploads always bypass the service worker',async()=>{
 const sw=worker();await sw.event('install').done();
 const paths=['/admin/','/admin/login/','/admin/index.html','/api/admin/session','/api/admin/ads','/_ads/ru/header/','/media/ads/banner.webp'];
 for(const path of paths){assert.ok(!sw.added.includes(path));const event=sw.event('fetch',{request:new Request('https://kelvorian.test'+path)});assert.equal(event.response,undefined,path);}
});
test('cache updates remove only old Kelvorian caches',async()=>{
 const sw=worker();await sw.event('activate').done();assert.deepEqual(sw.deleted,['kelvorian-obsolete']);
});

test('Italian manifest and local Xray editor participate in PWA caching',async()=>{
 const sw=worker(),messages=[];
 await sw.event('install').done();
 assert.ok(sw.added.includes('/it/manifest.webmanifest'));
 assert.ok(sw.added.some(path=>/^\/assets\/xray-config-.*\.js$/.test(path)));
 await sw.event('message',{data:{type:'CACHE_LANGUAGE',lang:'it'},source:{postMessage:value=>messages.push(value)}}).done();
 assert.equal(messages[0].success,true);
 const page={url:'https://kelvorian.test/it/xray-config/',method:'GET',mode:'navigate'};
 assert.equal(await (await sw.event('fetch',{request:page}).response).text(),'cached:/it/xray-config/');
});
