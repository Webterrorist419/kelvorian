import {number} from './calculators.js';
const limit=(w,h)=>{if(!w||!h||w>8192||h>8192||w*h>12000000)throw Error('resourceLimit');};
const canvas=(w,h)=>{limit(w,h);return new OffscreenCanvas(w,h);};
const colour=value=>/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(value)?value:(()=>{throw Error('invalidInput');})();
export async function decodeImage(file){
  if(!file||file.size>20*1024**2)throw Error('resourceLimit');
  let bitmap;try{bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});}catch{throw Error('invalidFile');}
  try{limit(bitmap.width,bitmap.height);}catch(error){bitmap.close();throw error;}return bitmap;
}
export function imagePosition(position,w,h,mw,mh,margin=16){
  const column=position.endsWith('left')?0:position.endsWith('right')?2:1,row=position.startsWith('top')?0:position.startsWith('bottom')?2:1;
  return [column===0?margin:column===2?w-mw-margin:(w-mw)/2,row===0?margin:row===2?h-mh-margin:(h-mh)/2];
}
async function finish(output,format='PNG'){
  const mime={PNG:'image/png',JPEG:'image/jpeg',WebP:'image/webp'}[format];if(!mime)throw Error('invalidInput');
  const blob=await output.convertToBlob({type:mime,quality:.9});if(blob.type!==mime)throw Error('encodingFailed');
  return {blob,preview:blob,width:output.width,height:output.height};
}
export async function imageOperation(tool,d){
  if(typeof OffscreenCanvas==='undefined')throw Error('unsupported');
  if(tool==='collage'){
    if(!d.files||d.files.length<2||d.files.length>16)throw Error('resourceLimit');
    const images=[];
    try{
      for(const file of d.files)images.push(await decodeImage(file));
      const columns=number(d.columns,{min:1,max:6,integer:true}),cw=number(d.cellWidth,{min:16,max:2000,integer:true}),ch=number(d.cellHeight,{min:16,max:2000,integer:true}),gap=number(d.gap,{min:0,max:200,integer:true});
      const output=canvas(columns*cw+(columns+1)*gap,Math.ceil(images.length/columns)*ch+(Math.ceil(images.length/columns)+1)*gap),ctx=output.getContext('2d');
      ctx.fillStyle=colour(d.background);ctx.fillRect(0,0,output.width,output.height);
      for(const [i,image]of images.entries()){const ratio=Math.min(cw/image.width,ch/image.height),w=image.width*ratio,h=image.height*ratio;ctx.drawImage(image,gap+(i%columns)*(cw+gap)+(cw-w)/2,gap+Math.floor(i/columns)*(ch+gap)+(ch-h)/2,w,h);}
      return await finish(output,d.format);
    }finally{images.forEach(image=>image.close());}
  }
  const image=await decodeImage(d.file);
  try{
    if(tool==='qr-reader'){
      const c=canvas(image.width,image.height),ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0);
      const {default:jsQR}=await import('jsqr'),pixels=ctx.getImageData(0,0,c.width,c.height),code=jsQR(pixels.data,c.width,c.height,{inversionAttempts:'attemptBoth'});
      if(!code)throw Error('qrNotFound');return {text:code.data};
    }
    if(tool==='svg-to-png'){
      const scale=number(d.scale,{min:.01,max:16}),w=number(d.targetWidth,{min:1,max:8192,integer:true}),rawHeight=number(d.targetHeight,{min:0,max:8192,integer:true}),h=rawHeight||Math.round(w*image.height/image.width),out=canvas(Math.round(w*scale),Math.round(h*scale));
      out.getContext('2d').drawImage(image,0,0,out.width,out.height);return await finish(out);
    }
    let output;
    if(tool==='image-rotate'){
      const angle=number(d.angle,{min:-36000,max:36000})*Math.PI/180,w=Math.max(1,Math.round(Math.abs(image.width*Math.cos(angle))+Math.abs(image.height*Math.sin(angle)))),h=Math.max(1,Math.round(Math.abs(image.width*Math.sin(angle))+Math.abs(image.height*Math.cos(angle))));
      output=canvas(w,h);const ctx=output.getContext('2d');if(d.format==='JPEG'){ctx.fillStyle='#ffffff';ctx.fillRect(0,0,w,h);}
      ctx.translate(w/2,h/2);ctx.rotate(angle);ctx.scale(d.flipHorizontal?-1:1,d.flipVertical?-1:1);ctx.drawImage(image,-image.width/2,-image.height/2);
    }else{
      output=canvas(image.width,image.height);const ctx=output.getContext('2d');if(d.format==='JPEG'){ctx.fillStyle='#ffffff';ctx.fillRect(0,0,output.width,output.height);}ctx.drawImage(image,0,0);
      if(tool==='watermark'){
        ctx.globalAlpha=number(d.opacity,{min:0,max:100})/100;
        if(d.markKind==='image'){
          const mark=await decodeImage(d.markImage);try{const w=output.width*number(d.markSize,{min:1,max:100})/100,h=mark.height*w/mark.width;ctx.drawImage(mark,...imagePosition(d.position,output.width,output.height,w,h),w,h);}finally{mark.close();}
        }else{
          if(d.markKind!=='text'||!d.markText||d.markText.length>500)throw Error('invalidInput');const size=number(d.fontSize,{min:1,max:500});ctx.font=`${size}px sans-serif`;ctx.fillStyle=colour(d.color);ctx.textBaseline='top';const width=Math.min(ctx.measureText(d.markText).width,output.width-32);ctx.fillText(d.markText,...imagePosition(d.position,output.width,output.height,width,size),Math.max(1,width));
        }ctx.globalAlpha=1;
      }else if(tool==='image-blur'||tool==='pixelate'){
        const x=Math.floor(output.width*number(d.x,{min:0,max:100})/100),y=Math.floor(output.height*number(d.y,{min:0,max:100})/100),w=Math.round(output.width*number(d.width,{min:.01,max:100})/100),h=Math.round(output.height*number(d.height,{min:.01,max:100})/100);
        if(x+w>output.width||y+h>output.height||w<1||h<1)throw Error('invalidInput');
        if(tool==='pixelate'){
          const block=number(d.block,{min:1,max:512,integer:true}),small=canvas(Math.max(1,Math.ceil(w/block)),Math.max(1,Math.ceil(h/block)));small.getContext('2d').drawImage(image,x,y,w,h,0,0,small.width,small.height);ctx.clearRect(x,y,w,h);ctx.imageSmoothingEnabled=false;ctx.drawImage(small,0,0,small.width,small.height,x,y,w,h);
        }else{
          const blurred=canvas(output.width,output.height),blur=blurred.getContext('2d');if(!('filter' in blur))throw Error('unsupported');blur.filter=`blur(${number(d.strength,{min:0,max:100})}px)`;blur.drawImage(image,0,0);ctx.clearRect(x,y,w,h);ctx.drawImage(blurred,x,y,w,h,x,y,w,h);
        }
      }else throw Error('invalidInput');
    }
    return await finish(output,d.format);
  }finally{image.close();}
}
