import test from 'node:test';
import assert from 'node:assert/strict';
import {validateText} from '../frontend/xray/validator.js';

test('strict JSON diagnostics point at the unexpected token and duplicate key',()=>{
  const text='{\n "inbounds": []\n "outbounds": []\n}';
  const [issue]=validateText(text).issues;
  assert.equal(issue.line,3);
  assert.equal(issue.column,2);
  assert.equal(issue.detail,',');
  assert.equal(text.slice(issue.offset,issue.offset+issue.length),'"outbounds"');
  assert.equal(validateText('{"x":0,"x":1}').issues[0].key,'duplicateKey');
  for(const s of ['{}','null','[1]','{"outbounds":[]}', '{"x":1,}', '{"x":NaN}', '{"x":9e999}', '/*comment*/{}','['.repeat(50000), ' '.repeat(524289)])assert.ok(validateText(s).invalid);
});
test('diagnostics identify individual fields without echoing their values',()=>{
  const config={inbounds:[{protocol:'socks',port:1080,tag:'local'}],outbounds:[{protocol:'vless',tag:'proxy',settings:{id:'short',address:'example.com',port:443,encryption:'none'},streamSettings:{security:'tls',tlsSettings:{}}}],routing:{rules:[{inboundTag:['local'],outboundTag:'proxy'}]}};
  assert.deepEqual(validateText(JSON.stringify(config)).issues,[]);
  config.outbounds[0].settings.port=65536;
  config.outbounds[0].settings.encryption='private-material';
  config.routing.rules[0].outboundTag='missing';
  const s=JSON.stringify(config,null,2);
  const {invalid,issues}=validateText(s);
  assert.ok(invalid);
  assert.deepEqual(issues.map(i=>i.path),['$.outbounds[0].settings.port','$.outbounds[0].settings.encryption','$.routing.rules[0].outboundTag']);
  assert.ok(!JSON.stringify(issues).includes('private-material'));
  for(const i of issues)assert.equal(i.line,s.slice(0,i.offset).split('\n').length);
});
test('REALITY, duplicate tags and unsupported extensions have distinct diagnostics',()=>{
  const config={inbounds:[{protocol:'vless',tag:'a',port:443,settings:{clients:[{id:''}],decryption:'none'},streamSettings:{security:'reality',realitySettings:{shortIds:['abc']}}},{protocol:'socks',port:8080,tag:'a'}]};
  const {issues}=validateText(JSON.stringify(config));
  for(const suffix of ['.shortIds[0]','.privateKey','.serverNames','.clients[0].id','[1].tag'])assert.ok(issues.some(i=>i.path.endsWith(suffix)),suffix);
  const unknown=validateText('{"outbounds":[{"protocol":"future"}]}');
  assert.ok(!unknown.invalid&&unknown.issues[0].warning);
});
