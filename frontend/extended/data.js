import {number} from './calculators.js';

export function safeTree(value,maxNodes=100000){
  const seen=new Set();let nodes=0;
  function visit(item,depth){
    if(++nodes>maxNodes||depth>40)throw Error('resourceLimit');
    if(item&&typeof item==='object'){
      if(seen.has(item))throw Error('invalidInput');seen.add(item);
      for(const key of Object.keys(item)){if(['__proto__','prototype','constructor'].includes(key))throw Error('invalidInput');visit(item[key],depth+1);}seen.delete(item);
    }
  }visit(value,0);return value;
}
export function parseCSV(text,delimiter=','){
  if(![',',';','\t','|'].includes(delimiter)||text.length>5*1024**2)throw Error('resourceLimit');
  text=text.replace(/^\uFEFF/,'');if(!text)return [];
  const rows=[];let row=[],field='',quoted=false,closed=false;
  const endField=()=>{row.push(field);field='';closed=false;};
  const endRow=()=>{endField();rows.push(row);row=[];if(rows.length>100000)throw Error('resourceLimit');};
  for(let i=0;i<text.length;i++){
    const char=text[i];
    if(quoted){if(char==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=char;}
    else if(char===delimiter)endField();
    else if(char==='\r'||char==='\n'){if(char==='\r'&&text[i+1]==='\n')i++;endRow();}
    else if(char==='"'){if(field||closed)throw Error('invalidInput');quoted=true;}
    else{if(closed)throw Error('invalidInput');field+=char;}
  }
  if(quoted)throw Error('invalidInput');if(field||row.length||closed||!/[\r\n]$/.test(text))endRow();return rows;
}
export function writeCSV(rows,delimiter=',',safe=true){
  if(![',',';','\t','|'].includes(delimiter))throw Error('invalidInput');
  return rows.map(row=>row.map(value=>{
    let s=String(value??'');if(safe&&/^[=+\-@\t\r]/.test(s))s="'"+s;
    return s.includes(delimiter)||/["\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;
  }).join(delimiter)).join('\r\n');
}
export function csvToJSON(text,{delimiter=',',headers=true,column='column'}={}){
  const rows=parseCSV(text,delimiter);if(!rows.length)return [];
  const names=headers?rows.shift():Array.from({length:rows.reduce((width,row)=>Math.max(width,row.length),0)},(_,i)=>column+' '+(i+1));
  if(names.some(n=>!n||['__proto__','constructor','prototype'].includes(n))||new Set(names).size!==names.length)throw Error('invalidInput');
  return rows.map(row=>{if(row.length!==names.length)throw Error('invalidInput');return Object.fromEntries(names.map((name,i)=>[name,row[i]]));});
}
export function jsonToCSV(text,{delimiter=',',columns='',nested='json',safe=true}={}){
  const data=safeTree(JSON.parse(text));if(!Array.isArray(data)||data.some(row=>!row||typeof row!=='object'||Array.isArray(row)))throw Error('invalidInput');
  function flatten(row,prefix='',output={}){for(const [key,value]of Object.entries(row)){const path=prefix?prefix+'.'+key:key;if(value&&typeof value==='object'&&!Array.isArray(value))flatten(value,path,output);else output[path]=value;}return output;}
  const rows=data.map(row=>nested==='flatten'?flatten(row):row),available=[...new Set(rows.flatMap(Object.keys))];
  const names=columns.trim()?columns.split(',').map(x=>x.trim()):available;if(names.some(n=>!available.includes(n)))throw Error('invalidInput');
  return writeCSV([names,...rows.map(row=>names.map(name=>{const v=row[name];return v&&typeof v==='object'?JSON.stringify(v):v??'';}))],delimiter,safe);
}
export function pageRange(text,total){
  if(!text?.trim())return Array.from({length:total},(_,i)=>i);
  const pages=[];
  for(const item of text.split(',')){
    const match=item.trim().match(/^(\d+)(?:-(\d+))?$/);if(!match)throw Error('invalidInput');
    const start=number(match[1],{min:1,max:total,integer:true}),end=match[2]?number(match[2],{min:start,max:total,integer:true}):start;
    for(let page=start;page<=end;page++)pages.push(page-1);
  }return [...new Set(pages)];
}
