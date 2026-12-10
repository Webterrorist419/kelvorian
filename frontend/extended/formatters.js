import {safeTree,csvToJSON,jsonToCSV} from './data.js';
export async function formatText(tool,d){
  if(typeof d.text!=='string'||d.text.length>(tool.includes('csv')?5*1024**2:200000))throw Error('resourceLimit');
  switch(tool){
    case 'csv-to-json':return {text:JSON.stringify(csvToJSON(d.text,{delimiter:d.delimiter,headers:d.headers,column:d.columnLabel}),null,2)};
    case 'json-to-csv':return {text:jsonToCSV(d.text,{delimiter:d.delimiter,columns:d.columns,nested:d.nested,safe:d.safeCSV})};
    case 'yaml-to-json':{
      const {parseDocument}=await import('yaml'),doc=parseDocument(d.text,{uniqueKeys:true,schema:'core',strict:true});
      if(doc.errors.length||doc.warnings.length)throw Error('invalidInput');return {text:JSON.stringify(safeTree(doc.toJS({maxAliasCount:20})),null,2)};
    }
    case 'sql-formatter':{
      const {format}=await import('sql-formatter');return {text:format(d.text,{language:d.dialect,tabWidth:Number(d.indent)})};
    }
    case 'css-formatter':
    case 'js-formatter':{
      const {format}=await import('prettier/standalone');
      const plugins=tool==='css-formatter'?[await import('prettier/plugins/postcss')]:[await import('prettier/plugins/babel'),await import('prettier/plugins/estree')];
      return {text:await format(d.text,{parser:tool==='css-formatter'?'css':'babel',plugins,tabWidth:Number(d.indent)})};
    }
    case 'markdown':{const {marked}=await import('marked');return {text:d.text,html:marked.parse(d.text,{async:false})};}
    default:throw Error('invalidInput');
  }
}
