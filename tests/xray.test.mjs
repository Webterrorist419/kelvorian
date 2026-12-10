import {createConfigs,inspectConfig,keyPair,parseConfig,permitted,randomKey} from '../frontend/xray/model.js';
import assert from 'node:assert/strict';
import test from 'node:test';

const options={direction:'pair',protocol:'vless',listen:'127.0.0.1',remote:'localhost',port:'443',localPort:'1080',
 network:'raw',security:'tls',uuid:'550e8400-e29b-41d4-a716-446655440000',certificateFile:'cert.pem',keyFile:'key.pem'};
test('VLESS Vision pair shares identity and excludes server private material from client JSON',()=>{
 const {server,client}=createConfigs({...options,vision:true});
 assert.equal(server.inbounds[0].settings.clients[0].id,client.outbounds[0].settings.vnext[0].users[0].id);
 assert.equal(client.outbounds[0].settings.vnext[0].users[0].flow,'xtls-rprx-vision');
 assert.equal(server.inbounds[0].streamSettings.security,'tls');
 assert.doesNotMatch(JSON.stringify(client),/key.pem|allowInsecure/);
 assert.equal(client.inbounds[0].listen,'127.0.0.1');
 assert.throws(()=>createConfigs({...options,security:'none'}),/plain/);
 assert.equal(permitted('vless','xhttp','reality',true),false);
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
