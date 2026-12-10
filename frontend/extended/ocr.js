// Small cancellable client for the pinned Tesseract.js worker protocol.
// Upstream: naptha/tesseract.js, Apache-2.0; see THIRD_PARTY.md.
export function createOCR(runtime,onProgress){
  const worker=new Worker(runtime+'/tesseract/worker.min.js'),pending=new Map();let sequence=0,stopped=false;
  const call=(action,payload)=>new Promise((resolve,reject)=>{if(stopped)return reject(Error('cancelled'));const jobId=String(++sequence);pending.set(jobId,{resolve,reject});worker.postMessage({workerId:'kelvorian',jobId,action,payload});});
  worker.onmessage=({data})=>{
    if(data.status==='progress'){onProgress(data.data.progress||0);return;}
    const job=pending.get(data.jobId);if(!job)return;pending.delete(data.jobId);
    data.status==='resolve'?job.resolve({data:data.data}):job.reject(Error('invalidFile'));
  };
  const terminate=()=>{stopped=true;worker.terminate();for(const job of pending.values())job.reject(Error('cancelled'));pending.clear();};
  worker.onerror=()=>{for(const job of pending.values())job.reject(Error('unsupported'));pending.clear();worker.terminate();stopped=true;};
  return {terminate,async recognize(file,language){
    await call('load',{options:{lstmOnly:true,corePath:runtime+'/tesseract/core',logging:false}});
    await call('loadLanguage',{langs:language,options:{langPath:runtime+'/tessdata',gzip:false,lstmOnly:true,cacheMethod:'none'}});
    await call('initialize',{langs:language,oem:1,config:{}});
    return call('recognize',{image:new Uint8Array(await file.arrayBuffer()),options:{},output:{text:true}});
  }};
}
