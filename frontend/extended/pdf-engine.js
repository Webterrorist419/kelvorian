import {PDFDocument,rgb} from 'pdf-lib';
import {number} from './calculators.js';
import {pageRange} from './data.js';
import {imagePosition} from './image-ops.js';

export async function modifyPDF(tool,d,progress=()=>{}){
  if(!d.file||d.file.size>50*1024**2)throw Error('resourceLimit');
  let source;try{source=await PDFDocument.load(await d.file.arrayBuffer(),{updateMetadata:false});}catch{throw Error('invalidFile');}
  const total=source.getPageCount();if(total<1||total>100)throw Error('resourceLimit');
  if(tool==='pdf-reorder'){
    const order=pageRange(d.order,total);if(order.length!==total)throw Error('invalidInput');
    const target=await PDFDocument.create();for(const page of await target.copyPages(source,order))target.addPage(page);
    return {blob:new Blob([await target.save()],{type:'application/pdf'}),pages:total};
  }
  const selected=tool==='pdf-sign'?[number(d.page,{min:1,max:total,integer:true})-1]:pageRange(d.pages,total);
  let font,image;
  const graphic=tool==='pdf-sign'||tool==='pdf-watermark'&&d.markKind==='image';
  if(graphic){
    const file=tool==='pdf-sign'?d.signature:d.markImage;if(!file||file.size>20*1024**2)throw Error('invalidFile');
    try{image=await source.embedPng(await file.arrayBuffer());}catch{throw Error('invalidFile');}
  }else{
    const {default:fontkit}=await import('@pdf-lib/fontkit');source.registerFontkit(fontkit);
    const text=tool==='pdf-numbering'?d.numberFormat:d.markText;
    if(!text||text.length>500)throw Error('invalidInput');
    const name=/[\u0900-\u097f]/.test(text)?'notosansdevanagari':'notosans';
    const bytes=d.fontBytes||await fetch(d.runtime+'/fonts/'+name+'.ttf',{credentials:'omit'}).then(response=>{if(!response.ok)throw Error('apiError');return response.arrayBuffer();});
    font=await source.embedFont(bytes,{subset:true});
  }
  for(const [index,pageIndex]of selected.entries()){
    const page=source.getPage(pageIndex),{width,height}=page.getSize();
    if(graphic){
      const w=width*number(d.markSize,{min:1,max:100})/100,h=w*image.height/image.width;let x,y;
      if(tool==='pdf-sign'){x=width*number(d.x,{min:0,max:100})/100;y=height*number(d.y,{min:0,max:100})/100;if(x+w>width||y+h>height)throw Error('invalidInput');}
      else [x,y]=imagePosition(d.position,width,height,w,h);
      page.drawImage(image,{x,y:height-y-h,width:w,height:h,opacity:tool==='pdf-sign'?1:number(d.opacity,{min:0,max:100})/100});
    }else{
      const size=number(d.fontSize,{min:4,max:300}),text=tool==='pdf-numbering'?String(d.numberFormat).replaceAll('{n}',String(number(d.start,{min:0,max:1e9,integer:true})+index)):d.markText;
      const tw=font.widthOfTextAtSize(text,size),[x,y]=imagePosition(d.position,width,height,tw,size);
      if(tw>width-16)throw Error('invalidInput');
      page.drawText(text,{x:Math.max(0,x),y:height-y-size,size,font,color:rgb(.72,.54,.18),opacity:tool==='pdf-numbering'?1:number(d.opacity,{min:0,max:100})/100});
    }
    progress((index+1)/selected.length);
  }
  return {blob:new Blob([await source.save()],{type:'application/pdf'}),pages:total};
}
