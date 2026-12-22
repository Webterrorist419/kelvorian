import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeAddress,probeAddress} from '../frontend/lib/ip.js';

test('IPv6 retries via dual stack when the IPv6-only name fails',async()=>{
  const hosts=[];
  const result=await probeAddress(6,async url=>{
    hosts.push(new URL(url).hostname);
    if(hosts.length===1)throw new TypeError('DNS failure');
    return {ok:true,json:async()=>({ip:'2606:4700::1234'})};
  });
  assert.deepEqual(hosts,['api6.ipify.org','api64.ipify.org']);
  assert.equal(result.ip,'2606:4700::1234');
});

test('IP probes use separate IPv4-only and IPv6-only endpoints without credentials',async()=>{
  for(const [version,ip,host]of [[4,'192.0.2.5','api.ipify.org'],[6,'2001:0db8:0:0::5','api6.ipify.org']]){
    const result=await probeAddress(version,async(url,options)=>{
      assert.equal(new URL(url).hostname,host);assert.equal(options.credentials,'omit');
      assert.equal(options.referrerPolicy,'no-referrer');assert.equal(options.cache,'no-store');
      assert.ok(options.signal instanceof AbortSignal);
      return {ok:true,json:async()=>({ip})};
    });
    assert.equal(result.version,version);assert.equal(result.ip,version===4?ip:'2001:db8::5');
  }
});

test('a failed or wrong-family probe is never reported as an IPv6 address',async()=>{
  await assert.rejects(probeAddress(6,async()=>({ok:true,json:async()=>({ip:'192.0.2.1'})})),/invalidIP/);
  await assert.rejects(probeAddress(6,async()=>({ok:false})),/apiError/);
  await assert.rejects(probeAddress(6,async()=>{throw new TypeError('network failure');}));
  for(const value of ['2001:db8::1/64','::g','<script>',null])assert.throws(()=>normalizeAddress(value,6));
});
