import assert from 'node:assert/strict';
import {execFile,execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {validateText} from '../frontend/xray/validator.js';
import {VERSION,createConfigs,importConfig,inspectConfig,inbound,outbound,keyPair,transport} from '../frontend/xray/model.js';
import {generateEncryptionPair,parseEncryption,validateEncryptionPair} from '../frontend/xray/vless-encryption.js';

const binary=process.env.KELVORIAN_XRAY_TEST_BIN&&resolve(process.env.KELVORIAN_XRAY_TEST_BIN);
const loopback='127.0.0.1';
const exec=promisify(execFile);
function withCore(context){
  const cwd=mkdtempSync(join(tmpdir(),'kelvorian-xray-'));
  context.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const run=args=>execFileSync(binary,args,{cwd,encoding:'utf8',timeout:10000});
  assert.ok(run(['version']).startsWith('Xray '+VERSION.slice(1)+' '),'Unexpected Xray-core version');
  run(['tls','cert','-domain=localhost','-expire=1h','-file='+join(cwd,'tls')]);
  const defaults={direction:'pair',protocol:'vless',listen:loopback,remote:loopback,port:'24443',localPort:'21080',
    network:'raw',security:'tls',uuid:'550e8400-e29b-41d4-a716-446655440000',
    path:'/proxy',xmode:'packet-up',serviceName:'proxy',kcpMTU:'1350',tti:'20',username:'test',password:'test-only',
    method:'aes-256-gcm',confirmPlain:true,certificateFile:join(cwd,'tls.crt'),keyFile:join(cwd,'tls.key')};
  function file(name,value){
    const destination=join(cwd,name+'.json');
    writeFileSync(destination,JSON.stringify(value));
    return destination;
  }
  return {cwd,run,defaults,file};
}

test('Xray-core validates Kelvorian exports and both reference vlessenc key pairs',{skip:!binary},async context=>{
  const {run,defaults,file}=withCore(context);
  let count=0;
  function check(name,options){
    for(const [side,value] of Object.entries(createConfigs({...defaults,...options}))){
      assert.deepEqual(inspectConfig(value).errors,[],name+'-'+side);
      assert.deepEqual(validateText(JSON.stringify(value)).issues.filter(v=>!v.warning),[],name+'-'+side);
      assert.match(run(['run','-test','-c',file(name+'-'+side,value)]),/Configuration OK/);
      count++;
    }
  }
  const keys=await keyPair(true);
  const reality={security:'reality',serverName:'example.org',target:'example.org:443',shortId:'abcd',
    realityPrivate:keys.privateKey,realityPublic:keys.publicKey};
  for(const network of transport)check('network-'+network,{network,...(network==='kcp'?{security:'none'}:{})});
  for(const network of ['raw','xhttp','grpc'])check('reality-'+network,{network,...reality});
  for(const protocol of inbound.filter(p=>p!=='wireguard'))check('protocol-'+protocol,{protocol});
  for(const protocol of outbound.filter(p=>!inbound.includes(p)))check('protocol-'+protocol,{protocol,direction:'client'});
  const server=await keyPair(), client=await keyPair();
  check('wireguard',{protocol:'wireguard',serverAddress:'10.0.0.1/32',clientAddress:'10.0.0.2/32',
    serverAllowed:'10.0.0.2/32',clientAllowed:'0.0.0.0/0',wgMTU:'1420',serverPrivate:server.privateKey,
    serverPublic:server.publicKey,clientPrivate:client.privateKey,clientPublic:client.publicKey});
  for(const authentication of ['x25519','mlkem768']){
    const pair={...generateEncryptionPair(authentication),encryptionMode:'enabled'};
    check(authentication+'-raw',{...pair,security:'none'});
    check(authentication+'-tls-vision',{...pair,vision:true});
    check(authentication+'-reality',{...pair,...reality});
    check(authentication+'-xhttp-vision',{...pair,network:'xhttp',security:'none',vision:true,xPaddingBytes:'10-30',
      scMaxEachPostBytes:'1024',scMaxBufferedPosts:'16'});
    for(const direction of ['server','client'])check(authentication+'-'+direction,{...pair,direction});
  }
  const reference=[...run(['vlessenc']).matchAll(/"decryption": "(.*?)"\s+"encryption": "(.*?)"/g)];
  assert.equal(reference.length,2);
  reference.forEach(([,decryption,encryption],i)=>{
    validateEncryptionPair(parseEncryption(decryption,'server'),parseEncryption(encryption,'client'));
    check('reference-'+i,{encryptionMode:'manual',decryption,encryption,security:'none'});
  });
  check('xhttp-h2',{network:'xhttp',h2Params:'{"MaxConcurrentStreams":64}'});
  for(const protocol of ['vless','vmess']){
    check('multiplex-'+protocol,{protocol,direction:'client',maxInnerConns:'8',maxReuseTimes:'256',
      xudpMaxInnerConns:'4',xudpMaxReuseTimes:'64',xudpProxyUDP443:'reject'});
  }
  for(const protocol of ['vless','vmess','trojan','shadowsocks','http','socks']){
    const legacy={address:loopback,port:24443};
    const byId=['vless','vmess'].includes(protocol);
    if(byId)legacy.users=[{id:defaults.uuid,...(protocol==='vless'?{encryption:'none'}:{security:'auto'})}];
    else if(protocol==='http'||protocol==='socks')legacy.users=[{user:'demo',pass:'test-only'}];
    else Object.assign(legacy,{password:'test-only',...(protocol==='shadowsocks'?{method:defaults.method}:{})});
    const old={outbounds:[{protocol,settings:{[byId?'vnext':'servers']:[legacy]},
      ...(byId?{mux:{enabled:true,concurrency:8}}:{})}]};
    const {config,migrated}=importConfig(JSON.stringify(old));
    assert.ok(migrated);
    assert.deepEqual(inspectConfig(config).errors,[]);
    assert.deepEqual(validateText(JSON.stringify(config)).issues.filter(v=>!v.warning),[]);
    assert.match(run(['run','-test','-c',file('upgraded-'+protocol,config)]),/Configuration OK/);
    count++;
  }
  assert.equal(count,68);
  context.diagnostic(count+' exported configurations accepted by Xray-core '+VERSION);
});

async function listen(server){
  server.listen(0,loopback);
  await once(server,'listening');
  return server.address().port;
}
async function unusedPort(){
  const socket=createServer();
  const port=await listen(socket);
  await new Promise(resolve=>socket.close(resolve));
  return port;
}
for(const authentication of ['x25519','mlkem768']){
  test('Xray-core passes a loopback HTTP request through VLESS '+authentication,{skip:!binary,timeout:10000},async context=>{
    const {cwd,defaults,file}=withCore(context);
    const echo=createServer((request,response)=>response.end('kelvorian '+request.url));
    const destination=await listen(echo);
    const port=await unusedPort(), localPort=await unusedPort();
    const {client,server}=createConfigs({...defaults,...generateEncryptionPair(authentication),encryptionMode:'enabled',
      security:'none',port:String(port),localPort:String(localPort)});
    // Test-only exception to the core's default block on private destinations.
    server.outbounds[0].settings.firewall=[{action:'allow',network:'tcp',ip:[loopback+'/32'],port:destination}];
    const processes=[['server',server],['client',client]].map(([side,value])=>
      spawn(binary,['run','-c',file(side,value)],{cwd,stdio:'ignore',windowsHide:true}));
    try{
      let result;
      for(let attempt=0;attempt<5;attempt++){
        result=await exec('curl',['--silent','--show-error','--fail','--noproxy','','--max-time','1',
          '--socks5-hostname',loopback+':'+localPort,'http://'+loopback+':'+destination+'/check'])
          .then(response=>response.stdout).catch(error=>error.stderr||error.message);
        if(result==='kelvorian /check')break;
        if(processes.some(child=>child.exitCode!==null))break;
        await delay(50);
      }
      assert.equal(result,'kelvorian /check');
    }finally{
      await Promise.all(processes.map(async child=>{
        if(child.exitCode!==null||child.signalCode!==null)return;
        const closed=once(child,'exit');
        child.kill();
        await closed;
      }));
      echo.closeAllConnections();
      await new Promise(resolve=>echo.close(resolve));
    }
  });
}
