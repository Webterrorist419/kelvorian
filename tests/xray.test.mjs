import {VERSION,importConfig,createConfigs,inspectConfig,keyPair,parseConfig,permitted,randomKey} from '../frontend/xray/model.js';
import {generateEncryptionPair,parseEncryption,validateEncryptionPair} from '../frontend/xray/vless-encryption.js';
import {render} from '../frontend/tools/xray-config.js';
import {applicableSettings,connectionRequirements} from '../frontend/xray/wizard.js';
import {parameterInfo,optionLabel} from '../frontend/xray/fields.js';
import {editorSections} from '../frontend/xray/editor.js';
import {languages} from '../frontend/registry.js';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const options={direction:'pair',protocol:'vless',listen:'127.0.0.1',remote:'localhost',port:'443',localPort:'1080',
 network:'raw',security:'tls',uuid:'550e8400-e29b-41d4-a716-446655440000',certificateFile:'cert.pem',keyFile:'key.pem'};
test('VLESS Vision pair shares identity and excludes server private material from client JSON',()=>{
 const {server,client}=createConfigs({...options,vision:true});
 assert.equal(server.inbounds[0].settings.clients[0].id,client.outbounds[0].settings.id);
 assert.equal(client.outbounds[0].settings.flow,'xtls-rprx-vision');
 assert.equal(server.inbounds[0].streamSettings.security,'tls');
 assert.doesNotMatch(JSON.stringify(client),/key.pem|allowInsecure/);
 assert.equal(client.inbounds[0].listen,'127.0.0.1');
 assert.throws(()=>createConfigs({...options,security:'none'}),/plain/);
 assert.equal(permitted('vless','xhttp','reality',true),false);
});
test('all proxy clients use flat settings, with no legacy wrappers',()=>{
 for(const protocol of ['vless','vmess','http','socks','trojan','shadowsocks']){
  const {client}=createConfigs({...options,protocol,username:'test',password:'example',method:'aes-256-gcm'});
  const s=client.outbounds[0].settings;
  assert.equal(s.address,'localhost');assert.equal(s.port,443);
  for(const key of ['vnext','servers','users'])assert.ok(!Object.hasOwn(s,key));
  assert.deepEqual(inspectConfig(client).errors,[]);
  if(['http','socks'].includes(protocol))assert.deepEqual([s.user,s.pass],['test','example']);
 }
 const {client}=createConfigs({...options,protocol:'blackhole',direction:'client'});
 assert.deepEqual(client.outbounds[0],{tag:'out',protocol:'freedom',settings:{firewall:[{action:'block'}]}});
});
test('migration preserves extensions, DNS and new settings and does not lose ambiguous data',()=>{
 const endpoint={address:'localhost',port:443,users:[{id:options.uuid,encryption:'none',extra:{ok:true}}]};
 const old={dns:{servers:['localhost']},outbounds:[
  {protocol:'vless',custom:123,settings:{vnext:[endpoint]},mux:{enabled:true,concurrency:8,xudpConcurrency:4}},
  {protocol:'freedom',settings:{finalRules:[{action:'block',blockDelay:50}]}},
 ]};
 const {config,migrated}=importConfig(JSON.stringify(old));
 assert.ok(migrated);assert.deepEqual(config.dns,old.dns);
 assert.deepEqual(config.outbounds[0].settings.extra,{ok:true});
 assert.equal(config.outbounds[0].custom,123);
 assert.deepEqual(config.outbounds[0].settings.multiplex,{maxInnerConns:8,xudpMaxInnerConns:4});
 assert.deepEqual(config.outbounds[1].settings,{firewall:[{action:'block',delay:50}]});
 assert.deepEqual(importConfig(JSON.stringify(config)),{config,migrated:false});
 for(const settings of [{vnext:[endpoint,endpoint]},{vnext:[{...endpoint,users:[...endpoint.users,...endpoint.users]}]},
                         {address:'other',vnext:[endpoint]},{vnext:[]},{vnext:null}]){
  const input={outbounds:[{protocol:'vless',settings}]};
  const result=importConfig(JSON.stringify(input));
  assert.deepEqual(result,{config:input,migrated:false});
  assert.ok(inspectConfig(result.config).errors.includes('legacyOutbound'));
 }
});
test('multiplex limits, legacy warnings and reverse routing follow the new schema',()=>{
 const {server,client}=createConfigs({...options,maxInnerConns:'8',xudpProxyUDP443:'reject'});
 const out=client.outbounds[0];
 assert.deepEqual(out.settings.multiplex,{maxInnerConns:8,xudpProxyUDP443:'reject'});
 assert.ok(!server.inbounds[0].settings.multiplex);
 assert.throws(()=>createConfigs({...options,maxInnerConns:'32768'}),{field:'maxInnerConns'});
 assert.throws(()=>createConfigs({...options,network:'xhttp',path:'/x',xmode:'auto',h2Params:'[]'}),{field:'h2Params'});
 assert.equal(applicableSettings({...options,direction:'server'}).multiplex,false);
 out.settings.reverse={tag:'rev-in'};
 client.routing={rules:[{inboundTag:['rev-in'],outboundTag:'out'}]};
 server.inbounds[0].settings.clients[0].reverse={tag:'rev-out'};
 server.routing={rules:[{outboundTag:'rev-out'}]};
 for(const value of [client,server])assert.deepEqual(inspectConfig(value).errors,[]);
 out.settings.multiplex.maxInnerConns=-1;
 out.mux={enabled:true};
 client.reverse={bridges:[]};
 const result=inspectConfig(client);
 assert.ok(result.errors.includes('legacyReverse')&&result.errors.includes('multiplexInvalid'));
 assert.ok(result.warnings.includes('legacyMux'));
});
test('XHTTP separates client-only limits and validates conflicting XMUX options',()=>{
 const shared={...options,network:'xhttp',path:'/proxy',xmode:'packet-up',xPaddingBytes:'10-30',headers:'{"X-Test":"1"}',maxConnections:'4'};
 const {server,client}=createConfigs(shared);
 assert.equal(server.inbounds[0].streamSettings.xhttpSettings.xmux,undefined);
 assert.equal(client.outbounds[0].streamSettings.xhttpSettings.xmux.maxConnections,4);
 assert.equal(client.outbounds[0].streamSettings.xhttpSettings.xPaddingBytes,'10-30');
 assert.throws(()=>createConfigs({...shared,maxConcurrency:'1'}),/incompatible/);
});
test('imports preserve arbitrary keys and reject numbers that would round silently',()=>{
 const data=parseConfig('{"inbounds":[{"protocol":"custom","settings":{"private":42}}],"__proto__":{"custom":true},"arbitrary":[0,null]}');
 assert.deepEqual(parseConfig(JSON.stringify(data)),data);
 assert.deepEqual(inspectConfig(data).warnings,['unknownProtocol']);
 assert.equal({}.custom,undefined);
 assert.throws(()=>parseConfig('{"unknown":9007199254740993}'),/unsafeNumber/);
 assert.throws(()=>parseConfig('{"unknown":Infinity}'),/invalidJSON/);
});
test('WireGuard keys are interoperable and client peers receive the server public key',async()=>{
 const server=await keyPair(), client=await keyPair(), psk=randomKey();
 const pair=createConfigs({...options,protocol:'wireguard',serverAddress:'10.0.0.1/32',clientAddress:'10.0.0.2/32',
   serverAllowed:'10.0.0.2/32',clientAllowed:'0.0.0.0/0',wgMTU:'1420',psk,
   serverPrivate:server.privateKey,serverPublic:server.publicKey,clientPrivate:client.privateKey,clientPublic:client.publicKey});
 assert.equal(pair.client.outbounds[0].settings.peers[0].publicKey,server.publicKey);
 assert.equal(pair.server.inbounds[0].settings.peers[0].publicKey,client.publicKey);
 assert.doesNotMatch(JSON.stringify(pair.client),new RegExp(server.privateKey.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
});

test('VLESS Encryption uses separate server and client settings for both authentication modes',()=>{
 for(const [authentication,lengths] of [['x25519',[32,32]],['mlkem768',[64,1184]]]){
  const keys=generateEncryptionPair(authentication);
  const {server,client}=createConfigs({...options,...keys,encryptionMode:'enabled',security:'none',remote:'example.org'});
  const user=client.outbounds[0].settings;
  assert.equal(server.inbounds[0].settings.decryption,keys.decryption);
  assert.equal(user.encryption,keys.encryption);
  assert.equal(server.inbounds[0].settings.clients[0].encryption,undefined);
  assert.ok(!JSON.stringify(client).includes(keys.decryption));
  assert.deepEqual(['server','client'].map((side,i)=>parseEncryption(Object.values(keys)[i],side).keys[0].length),lengths);
  assert.deepEqual(inspectConfig(server).errors,[]);
  assert.deepEqual(inspectConfig(client).errors,[]);
  assert.ok(createConfigs({...options,direction:'server',encryptionMode:'manual',decryption:keys.decryption}).server);
  assert.ok(createConfigs({...options,direction:'client',encryptionMode:'manual',encryption:keys.encryption}).client);
  assert.throws(()=>createConfigs({...options,encryptionMode:'manual',...keys,encryption:generateEncryptionPair(authentication).encryption}),{message:'encryptionMismatch',field:'encryption'});
  assert.throws(()=>createConfigs({...options,encryptionMode:'manual',...keys,encryption:keys.encryption.replace('native','xorpub')}),/encryptionMismatch/);
 }
});

test('manual VLESS rejects invalid formats and permits documented padding',()=>{
 const pair=generateEncryptionPair('x25519');
 const padded=pair.decryption.replace('.600s.','.100-500s.100-111-1111.75-0-111.50-0-3333.');
 validateEncryptionPair(parseEncryption(padded,'server'),parseEncryption(pair.encryption,'client'));
 assert.throws(()=>parseEncryption(padded.replace('100-111-1111','100-01-1111'),'server'),/encryptionInvalid/);
 assert.throws(()=>parseEncryption(pair.encryption.replace('0rtt','600s'),'client'),/encryptionInvalid/);
 assert.throws(()=>parseEncryption(pair.decryption+'.xyz','server'),/encryptionInvalid/);
 assert.throws(()=>parseEncryption('mlkem768x25519plus.native.0rtt.'+'A'.repeat(43),'client'),/encryptionInvalid/);
 assert.throws(()=>createConfigs({...options,remote:'example.org',security:'none',confirmPlain:true}),{message:'publicPlain',field:'remote'});
 assert.throws(()=>createConfigs({...options,port:'0'}),{message:'invalidInput',field:'port'});
});

test('XHTTP rejects incompatible options and omits fields on the wrong side',()=>{
 const settings={...options,network:'xhttp',path:'/proxy',xmode:'packet-up',scMaxBufferedPosts:'16',maxConnections:'4'};
 const {client,server}=createConfigs(settings);
 assert.equal(server.inbounds[0].streamSettings.xhttpSettings.scMaxBufferedPosts,16);
 assert.equal(client.outbounds[0].streamSettings.xhttpSettings.scMaxBufferedPosts,undefined);
 assert.throws(()=>createConfigs({...settings,xmode:'stream-one',downloadSettings:'{}'}),{field:'downloadSettings'});
 assert.throws(()=>createConfigs({...settings,xmode:'stream-up',uplinkHTTPMethod:'GET'}),{field:'uplinkHTTPMethod'});
});

test('structural validation follows routing references and preserves extension fields',()=>{
 const config=parseConfig('{"outbounds":[{"protocol":"freedom","tag":"direct","custom":{"keep":true}}],"routing":{"rules":[{"outboundTag":"missing"}]}}');
 assert.deepEqual(inspectConfig(config).errors,['referenceTag']);
 config.routing.rules[0].outboundTag='direct';
 assert.deepEqual(inspectConfig(config).errors,[]);
 assert.equal(parseConfig(JSON.stringify(config)).outbounds[0].custom.keep,true);
});

test('wizard exposes only applicable security, credentials and transport controls',()=>{
 const pair={direction:'pair',protocol:'vless',network:'xhttp',security:'reality',encryptionMode:'manual'};
 const vless=applicableSettings(pair);
 assert.ok(vless.xhttp&&vless.xmux&&vless.realityServer&&vless.realityClient&&vless.encryption&&vless.decryption);
 assert.ok(!vless.tlsServer&&!vless.grpc&&!vless.encryptionKeys);
 assert.ok(connectionRequirements(vless).includes('shortId'));
 assert.ok(!connectionRequirements(vless).includes('certificateFile'));
 const trojan=applicableSettings({...pair,protocol:'trojan',network:'raw',security:'tls',direction:'server'});
 assert.ok(trojan.pass&&trojan.tlsServer);
 assert.ok(!trojan.xhttp&&!trojan.xmux&&!trojan.encryptionMode&&!trojan.uuid&&!trojan.reality);
});

test('Xray operations feed existing analytics with event metadata and no form content',async()=>{
 const read=path=>readFileSync(new URL('../frontend/'+path,import.meta.url),'utf8');
 for(const path of ['tools/xray-config.js','xray/model.js','xray/editor.js','xray/wizard.js','xray/vless-encryption.js']){
  assert.doesNotMatch(read(path),/\b(?:fetch|sendBeacon|XMLHttpRequest)\s*\(/);
 }
 const calls=[], handlers=new Map();
 let now=0,tick;
 const run=vm.createContext({
  document:{referrer:'',body:{dataset:{tool:'xray-config'}},visibilityState:'visible',addEventListener(){},removeEventListener(){}},
  navigator:{onLine:true},location:{pathname:'/ru/xray-config/',search:''},
  sessionStorage:{getItem:()=>null,setItem(){}},performance:{now:()=>now},crypto,URL,URLSearchParams,AbortSignal,
  addEventListener:(event,handler)=>handlers.set(event,handler),removeEventListener:()=>{},
  setInterval:handler=>{tick=handler;return 1;},clearInterval(){},
  CustomEvent:class {constructor(type,options){this.type=type;this.detail=options.detail;}},
  dispatchEvent:event=>handlers.get(event.type)?.(event),
  fetch:async(path,options)=>{
   calls.push({path,body:JSON.parse(options.body)});
   return {ok:true,status:200,json:async()=>({token:'test-token',accepted:true})};
  },
 });
 vm.runInContext(read('analytics.js').replaceAll('export function','function'),run);
 handlers.get('pointerdown')({isTrusted:true,target:{value:'local-configuration-test-value'}});
 await new Promise(resolve=>setImmediate(resolve));
 now=3500;await tick();
 vm.runInContext(read('lib/usage.js').replaceAll('export function','function')+"\nreportUsage('success');",run);
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(calls.map(call=>call.path),['/api/analytics/challenge','/api/analytics/confirm','/api/analytics/event']);
 assert.deepEqual(Object.keys(calls[2].body).sort(),['event','id','token','tool']);
 assert.equal(calls[2].body.tool,'xray-config');
 assert.doesNotMatch(JSON.stringify(calls),/local-configuration-test-value/);
});

test('all registered languages render translated Xray parameters and a consistent indexed page',()=>{
 const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const build=JSON.parse(read('dist/build-info.json'));
 const sitemap=read('dist/sitemap.xml');
 for(const lang of Object.keys(languages)){
  const locale=JSON.parse(read('frontend/locales/'+lang+'.json'));
  const form=render(locale);
  const html=read('dist/'+lang+'/xray-config/index.html');
  const canonical=build.origin+'/'+lang+'/xray-config/';
  assert.match(form,/id="xr-field-protocol"[^>]+name="protocol"/);
  assert.ok(html.includes('Xray-core '+VERSION));
  assert.ok(form.includes(locale['xray.xPaddingBytes']));
  assert.ok(form.includes(locale['xray.formatUUID']));
  assert.ok(form.includes('id="xr-panel-editor"'));
  assert.ok(form.includes('data-mode="simple"'));
  assert.ok(form.includes('data-range="scMinPostsIntervalMs"'));
  for(const key of editorSections){
   assert.ok(form.includes('data-section="'+key+'"'));
   assert.ok(locale['xray.'+key]);
  }
  for(const key of ['h2Params','maxInnerConns','xudpMaxReuseTimes','firewall','scMinPostsIntervalMs','maxConcurrency','serviceName','sniffing','sockopt','tcpKeepAliveInterval','statsUserUplink','queryStrategy']){
   const metadata=parameterInfo(locale,key);
   assert.ok(metadata.label!==key&&metadata.label!==locale['xray.extensionField']);
   assert.ok(metadata.info&&metadata.info!==metadata.label&&metadata.info!==locale['xray.extensionHelp']);
  }
  assert.equal(parameterInfo(locale,'__proto__').names,undefined);
  assert.equal(optionLabel(locale,'__proto__'),'__proto__');
  const bareParameters=[...form.matchAll(/<(?:span|p)(?: [^>]*)?>(scopeField|formatUUID|previewGuide|encryptionMode|xmode|scMaxEachPostBytes)<\//g)].map(match=>match[1]);
  assert.deepEqual(bareParameters,[]);
  assert.ok(html.includes('rel="canonical" href="'+canonical+'"'));
  for(const other of Object.keys(languages))assert.ok(html.includes('hreflang="'+other+'" href="'+build.origin+'/'+other+'/xray-config/"'));
  assert.ok(html.includes(locale['xray.freeAnswer']));
  assert.match(html,/"isAccessibleForFree":true/);
  assert.ok(sitemap.includes(canonical));
 }
});
