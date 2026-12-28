const KiB=1024,MAX_BLOCK=4096*KiB,BUDGET=16*1024*KiB;
export function latency(samples){
  const sorted=[...samples].sort((a,b)=>a-b);
  const changes=samples.slice(1).map((value,i)=>Math.abs(value-samples[i]));
  return {ping:sorted[Math.floor(sorted.length/2)],jitter:changes.reduce((a,b)=>a+b,0)/changes.length};
}
export function mbps(bytes,ms){return bytes*8/(1000*Math.max(ms,0.1));}

async function probe(path,signal,body){
  const headers={'X-Kelvorian-Test':'1'};
  if(body)headers['Content-Type']='application/octet-stream';
  const response=await fetch('/api/speedtest/'+path,{
    method:body?'POST':'GET',body,headers,cache:'no-store',credentials:'omit',
    mode:'same-origin',redirect:'error',signal,
  });
  if(!response.ok)throw Error(response.status===429?'rateLimit':response.status===408?'timeout':'apiError');
  return response;
}

async function transfer(direction,signal,ping,update){
  const upload=direction==='upload';
  const buffer=upload?new Uint8Array(MAX_BLOCK):null;
  if(upload)for(let i=0;i<buffer.length;i+=65536)crypto.getRandomValues(buffer.subarray(i,i+65536));
  let serial=0;
  async function block(size){
    const start=performance.now();
    const response=await probe(direction+'?size='+size+'&i='+(serial++),signal,buffer?.subarray(0,size));
    const received=upload?(await response.json()).bytes:(await response.arrayBuffer()).byteLength;
    if(received!==size)throw Error('apiError');
    return performance.now()-start;
  }
  // Estimate a block size for about 0.8 s per stream. The warm-up counts
  // towards the traffic cap, but not towards the reported throughput.
  const warm=64*KiB;
  const elapsed=await block(warm);
  let bytes=0;
  const start=performance.now();
  async function stream(){
    let remaining=(BUDGET-warm)/2;
    let rate=warm/Math.max(1,elapsed-ping)/2;
    for(let i=0;i<4;i++){
      const size=Math.min(remaining,MAX_BLOCK,Math.max(16*KiB,Math.round(rate*800)));
      const duration=await block(size);
      bytes+=size;
      remaining-=size;
      const ms=performance.now()-start;
      update(mbps(bytes,ms));
      if(ms>=3500||!remaining)break;
      rate=size/Math.max(1,duration-ping);
    }
  }
  await Promise.all([stream(),stream()]);
  return mbps(bytes,performance.now()-start);
}

export async function measure(signal,update){
  const samples=[];
  update('ping');
  for(let i=0;i<6;i++){
    const start=performance.now();
    const response=await probe('ping?i='+i,signal);
    if(response.status!==204)throw Error('apiError');
    if(i>0){
      const ms=performance.now()-start;
      samples.push(ms);
      update('ping',ms);
    }
  }
  const result=latency(samples);
  update('ping',result.ping);
  update('jitter',result.jitter);
  for(const direction of ['download','upload']){
    update(direction);
    result[direction]=await transfer(direction,signal,result.ping,value=>update(direction,value));
    update(direction,result[direction]);
  }
  return result;
}
