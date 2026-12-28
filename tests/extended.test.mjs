import test from 'node:test';
import assert from 'node:assert/strict';
import {renderExtra} from '../frontend/extended/workbench.js';
import {escapeHTML} from '../frontend/lib/json.js';
import ru from '../frontend/locales/ru.json' with {type:'json'};
import {calculate} from '../frontend/extended/calculators.js';
import {parseCSV,jsonToCSV,safeTree,pageRange} from '../frontend/extended/data.js';
import {generate} from '../frontend/extended/generators.js';
import {expandIPv6} from '../frontend/lib/subnet.js';
import {extraTools,equivalents} from '../frontend/extended/catalog.js';
import {specs} from '../frontend/extended/specs.js';
test('every added catalog entry has a specification, with two existing subnet equivalents',()=>{
 assert.equal(extraTools.length,51);assert.equal(Object.keys(equivalents).length,2);
 assert.deepEqual(new Set(extraTools.map(t=>t.id)),new Set(Object.keys(specs)));
});
test('privacy hints match the input and processing method',()=>{
 const expected={
  'qr-reader':'uploadPrivacy',ocr:'uploadPrivacy','remove-background':'uploadPrivacy',
  'pdf-sign':'pdfPrivacy','pdf-to-text':'pdfPrivacy',ppi:'calculationPrivacy',
  'csv-editor':'filePrivacy','certificate-decoder':'filePrivacy',
  gradient:'inputPrivacy',htpasswd:'inputPrivacy','mx-lookup':'x.mxNote',
 };
 for(const [id,key] of Object.entries(expected)){
  const hint=renderExtra(ru,id).match(/<p class="privacy-hint">(.*?)<\/p>/)?.[1];
  assert.ok(hint?.endsWith(escapeHTML(ru[key])),id);
 }
});
test('network units, IPv6 and invalid electrical and RAID combinations',()=>{
 assert.equal(calculate('download-time',{size:1,sizeUnit:'MiB',speed:1,speedUnit:'MiB/s'})[0].value,1);
 assert.equal(expandIPv6('2001:db8::1'),'2001:0db8:0000:0000:0000:0000:0000:0001');
 assert.equal(calculate('voltage-divider',{vin:12,r1:100,r2:100,solve:'vout'})[0].value,6);
 assert.throws(()=>calculate('led-resistor',{supply:2,vf:2,leds:1,current:20}));
 assert.throws(()=>calculate('raid-calculator',{disks:5,sizes:'4',raid:'10',unit:'TB'}));
});
test('CSV multiline quoting, formula neutralization, unsafe keys and PDF ranges',()=>{
 assert.deepEqual(parseCSV('a,b\r\n"one\ntwo","x""y"'),[['a','b'],['one\ntwo','x"y']]);
 assert.equal(jsonToCSV('[{"a":{"b":"=1+1"}}]',{nested:'flatten'}),"a.b\r\n'=1+1");
 assert.throws(()=>safeTree(JSON.parse('{"__proto__":1}')));
 assert.deepEqual(pageRange('3,1-2,3',3),[2,0,1]);assert.throws(()=>pageRange('4',3));
});
test('generators validate configuration fields and escape metadata',()=>{
 assert.throws(()=>generate('nginx-generator',{domain:'example.org;bad'}));
 assert.match(generate('meta-tags',{title:'<test>',description:'"',canonical:'https://example.org/',siteName:'Example'}).text,/&lt;test&gt;/);
});
