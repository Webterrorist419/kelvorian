export async function processImage(file,{mime='image/webp',quality=0.8,maxWidth=0,maxHeight=0}={},useWorker=true){
  let bitmap;
  try {bitmap=await createImageBitmap(file,{imageOrientation:'from-image'});} catch {
    if(typeof Image==='undefined')throw Error('invalidFile');
    bitmap=await new Promise((resolve,reject)=>{const url=URL.createObjectURL(file),img=new Image();img.onload=()=>{URL.revokeObjectURL(url);resolve(img);};img.onerror=()=>{URL.revokeObjectURL(url);reject(Error('invalidFile'));};img.src=url;});
  }
  try {
    const ratio=Math.min(1,maxWidth?maxWidth/bitmap.width:1,maxHeight?maxHeight/bitmap.height:1),width=Math.max(1,Math.round(bitmap.width*ratio)),height=Math.max(1,Math.round(bitmap.height*ratio));
    const canvas=useWorker&&typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(width,height):Object.assign(document.createElement('canvas'),{width,height});
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('encodingFailed');
    if(mime==='image/jpeg'){ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);}ctx.drawImage(bitmap,0,0,width,height);
    const blob=canvas.convertToBlob?await canvas.convertToBlob({type:mime,quality}):await new Promise(r=>canvas.toBlob(r,mime,quality));
    if(!blob||blob.type!==mime)throw Error('encodingFailed');
    return {blob,width,height};
  }finally{bitmap.close?.();}
}
