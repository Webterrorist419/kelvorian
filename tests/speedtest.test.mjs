import test from 'node:test';
import assert from 'node:assert/strict';
import {latency,mbps,measure} from '../frontend/lib/speedtest.js';

test('latency uses the median and jitter preserves sample order',()=>{
  assert.deepEqual(latency([2,10,6,8,4]),{ping:6,jitter:4.5});
  assert.equal(mbps(12500000,1000),100);
});

test('same-origin transfers stay within the advertised traffic budget',async t=>{
  const totals={download:0,upload:0};
  let pings=0;
  t.mock.method(globalThis,'fetch',async(path,options)=>{
    assert.equal(options.cache,'no-store');
    assert.equal(options.credentials,'omit');
    assert.equal(options.mode,'same-origin');
    assert.equal(options.headers['X-Kelvorian-Test'],'1');
    assert.ok(path.startsWith('/api/speedtest/'));
    if(path.includes('/ping?')){pings++;return {ok:true,status:204};}
    const size=Number(new URL(path,'https://example.test').searchParams.get('size'));
    assert.ok(size>0&&size<=4*1024**2);
    if(options.method==='POST'){
      assert.equal(options.body.byteLength,size);
      totals.upload+=size;
      return {ok:true,json:async()=>({bytes:size})};
    }
    totals.download+=size;
    return {ok:true,arrayBuffer:async()=>({byteLength:size})};
  });
  const result=await measure(new AbortController().signal,()=>{});
  assert.equal(pings,6);
  for(const key of Object.keys(totals)){
    assert.ok(totals[key]>0&&totals[key]<=16*1024**2);
    assert.ok(result[key]>0&&Number.isFinite(result[key]));
  }
});

test('rate limits and incomplete transfers do not produce speed readings',async t=>{
  const request=t.mock.method(globalThis,'fetch',async()=>({ok:false,status:429}));
  await assert.rejects(measure(new AbortController().signal,()=>{}),/rateLimit/);
  request.mock.mockImplementation(async()=>({ok:true,status:204,arrayBuffer:async()=>new ArrayBuffer(0)}));
  await assert.rejects(measure(new AbortController().signal,()=>{}),/apiError/);
});
