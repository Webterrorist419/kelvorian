import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBelow,randomNumbers,generatePassword,charsets} from '../frontend/lib/crypto.js';
import {calculateSubnet} from '../frontend/lib/subnet.js';
import {transformJSON,highlightJSON} from '../frontend/lib/json.js';
import {createQR,qrPayload} from '../frontend/lib/qr.js';
import jsQR from 'jsqr';

test('rejection sampling discards values outside the range',()=>{
 let calls=0;const source={getRandomValues(bytes){bytes[0]=[255,7][calls++];return bytes;}};
 assert.equal(randomBelow(10,source),7n);assert.equal(calls,2);assert.equal(randomBelow(1),0n);assert.throws(()=>randomBelow(0));
});
test('random generation handles negative and arbitrary-precision integers',()=>{
 const min=-(2n**100n),max=min+1000n,values=randomNumbers(min,max,200);assert.equal(values.length,200);assert.ok(values.every(v=>v>=min&&v<=max));
 assert.deepEqual(randomNumbers(9,9,3),[9n,9n,9n]);assert.throws(()=>randomNumbers(10,1,1));
});
test('unique sampling fills a complete range without duplicates',()=>{
 const values=randomNumbers(-30,30,61,{unique:true,sort:true});assert.equal(new Set(values).size,61);assert.equal(values[0],-30n);assert.equal(values.at(-1),30n);assert.throws(()=>randomNumbers(0,1,3,{unique:true}));
});
test('passwords contain every selected class and can exclude ambiguous characters',()=>{
 for(let i=0;i<100;i++){const {password}=generatePassword(20,undefined,true);assert.equal(password.length,20);assert.ok(!/[Il1O0o|]/.test(password));for(const group of Object.values(charsets))assert.ok([...password].some(c=>group.includes(c)));}
 assert.equal(generatePassword(1,{digits:true}).password.length,1);assert.throws(()=>generatePassword(3));assert.throws(()=>generatePassword(10,{}));
});
test('IPv4 subnet reference calculation',()=>{
 assert.deepEqual(calculateSubnet('192.168.1.10/24'),{version:4,prefix:24,address:'192.168.1.10',network:'192.168.1.0',mask:'255.255.255.0',broadcast:'192.168.1.255',first:'192.168.1.1',last:'192.168.1.254',count:'256',hosts:'254',cidr:'192.168.1.0/24'});
});
test('IPv4 /0, /31 and /32 semantics',()=>{
 assert.equal(calculateSubnet('192.0.2.1/0').count,'4294967296');assert.equal(calculateSubnet('192.0.2.1/0').hosts,'4294967294');
 const pair=calculateSubnet('192.0.2.1/31');assert.equal(pair.hosts,'2');assert.equal(pair.first,'192.0.2.0');assert.equal(pair.last,'192.0.2.1');assert.equal(pair.broadcast,null);
 const host=calculateSubnet('192.0.2.1/32');assert.equal(host.hosts,'1');assert.equal(host.first,host.last);assert.equal(host.broadcast,null);
});
test('IPv6 calculations preserve exact 128-bit counts',()=>{
 const r=calculateSubnet('2001:db8:1234:5678::abcd/64');assert.equal(r.network,'2001:db8:1234:5678::');assert.equal(r.count,'18446744073709551616');assert.equal(r.broadcast,null);
 assert.equal(calculateSubnet('::/0').count,(2n**128n).toString());assert.equal(calculateSubnet('::1/128').hosts,'1');assert.equal(calculateSubnet('::ffff:192.0.2.1/128').address,'::ffff:c000:201');
});
test('subnet rejects malformed IPs and prefixes',()=>{
 for(const s of ['999.1.2.3/24','1.2.3/24','1.2.3.4/33','1.2.3.4/-1','1.2.3.4/','::::/64','2001::db8::1/64','2001:db8/64','::/129','::g/64','::%eth0/64'])assert.throws(()=>calculateSubnet(s),s);
});
test('JSON formatting, validation and safe highlighting',()=>{
 assert.equal(transformJSON('{"a":1}',2),'{\n  "a": 1\n}');assert.equal(transformJSON(' { "a": [1,true] } ',0),'{"a":[1,true]}');assert.throws(()=>transformJSON('{"a":}'));
 const highlighted=highlightJSON('{"x":"<img src=x onerror=alert(1)>"}');assert.ok(!highlighted.includes('<img'));assert.ok(highlighted.includes('&lt;img'));assert.ok(highlighted.includes('syntax-key'));
});
function qrPixels(svg){
 const extent=Number(svg.match(/viewBox="0 0 (\d+)/)[1]),scale=6,size=extent*scale,pixels=new Uint8ClampedArray(size*size*4).fill(255);
 for(const m of svg.matchAll(/M(\d+),(\d+)h1v1h-1z/g)){const x=Number(m[1])*scale,y=Number(m[2])*scale;for(let j=y;j<y+scale;j++)for(let i=x;i<x+scale;i++){const k=(j*size+i)*4;pixels[k]=pixels[k+1]=pixels[k+2]=0;}}
 return jsQR(pixels,size,size);
}
test('independent scanner decodes generated QR including Unicode',()=>{
 for(const payload of ['https://example.com/a?b=1','Привет, мир! 🌍','नमस्ते दुनिया','WIFI:T:WPA;S:Cafe;P:12345678;H:false;;']){
  for(const correction of ['L','M','Q','H']){const result=qrPixels(createQR(payload,{correction}));assert.equal(result?.data,payload);}
 }
});
test('QR payload formats and escaping',()=>{
 assert.equal(qrPayload('email',{content:'hello@example.com'}),'mailto:hello@example.com');assert.equal(qrPayload('phone',{content:'+7 (999) 123-45-67'}),'tel:+79991234567');
 assert.ok(qrPayload('wifi',{ssid:'Cafe;free',password:'a:b',security:'WPA'}).includes('Cafe\\;free'));
 assert.throws(()=>qrPayload('url',{content:'javascript:alert(1)'}));assert.throws(()=>qrPayload('phone',{content:'<svg>'}));assert.throws(()=>qrPayload('text',{content:''}));
});
