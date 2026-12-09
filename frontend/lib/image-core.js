import {imageFormats,encodePixels,encodeICO} from './image-formats.js';

function makeCanvas(width,height,useWorker){
  return useWorker&&typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(width,height):Object.assign(document.createElement('canvas'),{width,height});
}
async function canvasBlob(canvas,mime,quality=1){
  const blob=canvas.convertToBlob?await canvas.convertToBlob({type:mime,quality}):await new Promise(r=>canvas.toBlob(r,mime,quality));
  if(!blob||blob.type!==mime)throw Error('encodingFailed');
  return blob;
}
async function readImage(file,useWorker){
  const signature=new Uint8Array(await file.slice(0,4).arrayBuffer());
  const isTIFF=signature[0]===0x49&&signature[1]===0x49&&signature[2]===42&&signature[3]===0||signature[0]===0x4d&&signature[1]===0x4d&&signature[2]===0&&signature[3]===42;
  if(isTIFF){
    try{
      const {default:UTIF}=await import('utif'),buffer=await file.arrayBuffer(),[first]=UTIF.decode(buffer);
      const width=first?.t256?.[0],height=first?.t257?.[0];
      if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>64_000_000)throw Error('invalidFile');
      UTIF.decodeImage(buffer,first);
      const pixels=UTIF.toRGBA8(first),canvas=makeCanvas(width,height,useWorker),context=canvas.getContext('2d');
      if(!context||pixels.length!==width*height*4)throw Error('invalidFile');
      context.putImageData(new ImageData(new Uint8ClampedArray(pixels),width,height),0,0);
      return canvas;
    }catch{throw Error('invalidFile');}
  }
  try{return await createImageBitmap(file,{imageOrientation:'from-image'});}catch{
    if(typeof Image==='undefined')throw Error('invalidFile');
    return new Promise((resolve,reject)=>{
      const url=URL.createObjectURL(file),img=new Image();
      img.onload=()=>{URL.revokeObjectURL(url);resolve(img);};img.onerror=()=>{URL.revokeObjectURL(url);reject(Error('invalidFile'));};img.src=url;
    });
  }
}

export async function processImage(file,{mime='image/webp',quality=0.8,maxWidth=0,maxHeight=0}={},useWorker=true){
  if(!imageFormats.some(([type])=>type===mime))throw Error('encodingFailed');
  const bitmap=await readImage(file,useWorker);
  try{
    const ico=mime==='image/vnd.microsoft.icon';
    const ratio=Math.min(1,maxWidth?maxWidth/bitmap.width:1,maxHeight?maxHeight/bitmap.height:1,ico?256/Math.max(bitmap.width,bitmap.height):1);
    const drawWidth=Math.max(1,Math.round(bitmap.width*ratio)),drawHeight=Math.max(1,Math.round(bitmap.height*ratio));
    const width=ico?Math.max(drawWidth,drawHeight):drawWidth,height=ico?width:drawHeight,canvas=makeCanvas(width,height,useWorker),ctx=canvas.getContext('2d');
    if(!ctx)throw Error('encodingFailed');
    if(['image/jpeg','image/bmp'].includes(mime)){ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);}
    ctx.drawImage(bitmap,Math.floor((width-drawWidth)/2),Math.floor((height-drawHeight)/2),drawWidth,drawHeight);
    let blob,preview;
    if(ico){
      preview=await canvasBlob(canvas,'image/png');
      blob=new Blob([encodeICO(new Uint8Array(await preview.arrayBuffer()),width,height)],{type:mime});
    }else if(['image/bmp','image/gif','image/tiff'].includes(mime)){
      blob=new Blob([await encodePixels(ctx.getImageData(0,0,width,height).data,width,height,mime)],{type:mime});
      if(mime!=='image/gif')preview=await canvasBlob(canvas,'image/png');
    }else blob=await canvasBlob(canvas,mime,quality);
    return {blob,preview,width,height};
  }finally{bitmap.close?.();}
}
