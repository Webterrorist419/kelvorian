export const imageFormats=[
  ['image/png','PNG','png'],['image/jpeg','JPEG','jpg'],['image/webp','WebP','webp'],
  ['image/bmp','BMP','bmp'],['image/gif','GIF','gif'],['image/tiff','TIFF','tiff'],
  ['image/vnd.microsoft.icon','ICO','ico'],
];
export const hasQuality=mime=>['image/jpeg','image/webp'].includes(mime);

export function encodeBMP(rgba,width,height){
  const stride=Math.ceil(width*3/4)*4,size=54+stride*height;
  const output=new Uint8Array(size),view=new DataView(output.buffer);
  output.set([0x42,0x4d]);view.setUint32(2,size,true);view.setUint32(10,54,true);
  view.setUint32(14,40,true);view.setInt32(18,width,true);view.setInt32(22,height,true);
  view.setUint16(26,1,true);view.setUint16(28,24,true);view.setUint32(34,stride*height,true);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const source=(y*width+x)*4,target=54+(height-1-y)*stride+x*3,alpha=rgba[source+3]/255;
    for(let c=0;c<3;c++)output[target+c]=Math.round(rgba[source+2-c]*alpha+255*(1-alpha));
  }
  return output;
}

export function encodeICO(png,width,height){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>256||height>256)throw Error('encodingFailed');
  const output=new Uint8Array(22+png.length),view=new DataView(output.buffer);
  view.setUint16(2,1,true);view.setUint16(4,1,true);
  output[6]=width===256?0:width;output[7]=height===256?0:height;
  view.setUint16(10,1,true);view.setUint16(12,32,true);
  view.setUint32(14,png.length,true);view.setUint32(18,22,true);output.set(png,22);
  return output;
}

export async function encodePixels(rgba,width,height,mime){
  if(mime==='image/bmp')return encodeBMP(rgba,width,height);
  if(mime==='image/tiff'){
    const {default:UTIF}=await import('utif');
    // Canvas pixels have straight (unassociated) alpha, TIFF ExtraSamples = 2.
    return new Uint8Array(UTIF.encodeImage(rgba,width,height,{t338:[2],t305:['Kelvorian']}));
  }
  if(mime==='image/gif'){
    if(width>65535||height>65535)throw Error('encodingFailed');
    const module=await import('gifenc');
    const {GIFEncoder,quantize,applyPalette}=module.quantize?module:module.default;
    let transparent=false;for(let i=3;i<rgba.length;i+=4)if(rgba[i]<128){transparent=true;break;}
    const palette=quantize(rgba,transparent?255:256),indices=applyPalette(rgba,palette),transparentIndex=palette.length;
    if(transparent){palette.push([0,0,0]);for(let i=0;i<indices.length;i++)if(rgba[i*4+3]<128)indices[i]=transparentIndex;}
    const gif=GIFEncoder();gif.writeFrame(indices,width,height,{palette,transparent,transparentIndex,repeat:-1});gif.finish();
    return gif.bytes();
  }
  throw Error('encodingFailed');
}
