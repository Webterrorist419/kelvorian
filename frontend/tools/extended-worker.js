import {specs} from '../extended/specs.js';
import {calculate,number} from '../extended/calculators.js';
import {generate,parseHeaders,ports} from '../extended/generators.js';

async function run(tool,data,progress){
  const spec=specs[tool];if(!spec)throw Error('invalidInput');
  if(spec.kind==='calculate')return {rows:calculate(tool,data)};
  if(spec.kind==='generate')return generate(tool,data);
  if(spec.kind==='format'||spec.kind==='markdown')return (await import('../extended/formatters.js')).formatText(tool,data);
  if(spec.kind==='table'){
    const {parseCSV}=await import('../extended/data.js'),table=parseCSV(data.text,data.delimiter),width=table.reduce((width,row)=>Math.max(width,row.length),1);
    if(table.length>500||width>50)throw Error('resourceLimit');return {table:table.map(row=>Array.from({length:width},(_,i)=>row[i]||''))};
  }
  if(spec.kind==='image')return (await import('../extended/image-ops.js')).imageOperation(tool,data);
  if(spec.kind==='pdf')return (await import('../extended/pdf-engine.js')).modifyPDF(tool,data,progress);
  if(spec.kind==='segment')return (await import('../extended/segment.js')).removeBackground(data,progress);
  if(spec.kind==='headers'){const result=parseHeaders(data.text);return {rows:[...result.rows,...result.delays]};}
  if(spec.kind==='ports'){
    const query=String(data.query).trim().toLowerCase();if(query.length>100)throw Error('invalidInput');
    return {rows:ports.filter(([port,protocol,name])=>[port,protocol,name].some(v=>String(v).toLowerCase().includes(query))).map(([port,protocol,name])=>({key:String(port)+' / '+protocol.toUpperCase(),value:name,raw:true}))};
  }
  if(spec.kind==='hash'){
    if(!/^[^:\r\n\x00]{1,100}$/.test(data.username)||!data.password||new TextEncoder().encode(data.password).length>72)throw Error('invalidInput');
    const {hash}=await import('bcryptjs');return {text:data.username+':'+await hash(data.password,number(data.cost,{min:4,max:14,integer:true}))};
  }
  if(spec.kind==='cron'){
    const {CronExpressionParser}=await import('cron-parser'),expression=[data.minute,data.hour,data.day,data.month,data.weekday].map(v=>String(v).trim()).join(' ');
    new Intl.DateTimeFormat('en',{timeZone:data.timezone});const cron=CronExpressionParser.parse(expression,{tz:data.timezone,currentDate:data.now?new Date(data.now):new Date()});
    return {text:expression,rows:[...['minute','hour','day','month','weekday'].map(key=>({key:'x.'+key,value:data[key]})),...Array.from({length:5},()=>({key:'x.nextRun',value:cron.next().toISOString(),date:true}))]};
  }
  if(spec.kind==='certificate'){
    const {X509Certificate,SubjectAlternativeNameExtension}=await import('@peculiar/x509');
    if(data.file?.size>2*1024**2||data.text?.length>200000)throw Error('resourceLimit');
    let certificate;try{certificate=new X509Certificate(data.file?await data.file.arrayBuffer():data.text);}catch{throw Error('invalidFile');}
    const fingerprint=Array.from(new Uint8Array(await certificate.getThumbprint('SHA-256')),b=>b.toString(16).padStart(2,'0')).join(':').toUpperCase(),san=certificate.getExtension(SubjectAlternativeNameExtension);
    return {rows:[['subject',certificate.subject],['issuer',certificate.issuer],['serial',certificate.serialNumber],['notBefore',certificate.notBefore.toISOString()],['notAfter',certificate.notAfter.toISOString()],['san',san?san.names.items.map(item=>item.type+': '+item.value).join(', '):'—'],['fingerprint',fingerprint]].map(([key,value])=>({key:'x.'+key,value}))};
  }
  throw Error('invalidInput');
}
self.onmessage=async({data:{id,tool,data}})=>{
  try{const result=await run(tool,data,progress=>self.postMessage({id,progress}));self.postMessage({id,result});}
  catch(error){self.postMessage({id,error:['invalidInput','resourceLimit','invalidFile','unsupported','encodingFailed','qrNotFound'].includes(error.message)?error.message:'invalidInput'});}
};
