import {decodeImage} from './image-ops.js';
import {number} from './calculators.js';

export async function removeBackground(d,progress){
  const image=await decodeImage(d.file);
  try{
    if(image.width*image.height>2000000)throw Error('resourceLimit');
    const {SamModel,AutoProcessor,RawImage,env}=await import('@huggingface/transformers');
    env.allowRemoteModels=false;env.allowLocalModels=true;env.localModelPath=d.runtime+'/models/';env.useBrowserCache=true;
    const ortBase=new URL(d.runtime+'/ort/',self.location.origin);
    const suffix=/Version\/(?:[1-9]|1\d|2[0-5])\..*Safari\//.test(navigator.userAgent)&&!navigator.gpu?'':'.asyncify';
    const ortFile='ort-wasm-simd-threaded'+suffix;
    env.useWasmCache=false;
    env.backends.onnx.wasm.wasmPaths={mjs:new URL(ortFile+'.mjs',ortBase).href,wasm:new URL(ortFile+'.wasm',ortBase).href};
    env.backends.onnx.wasm.numThreads=1;env.backends.onnx.wasm.proxy=false;
    const name='Xenova/slimsam-77-uniform',options={dtype:'q8',progress_callback:event=>{if(event.status==='progress')progress(Math.min(.6,(event.progress||0)/100*.6));}};
    let model;
    try{if(d.device==='auto'&&typeof navigator.gpu!=='undefined')model=await SamModel.from_pretrained(name,{...options,device:'webgpu'});}catch{}
    model??=await SamModel.from_pretrained(name,{...options,device:'wasm'});
    try{
      const processor=await AutoProcessor.from_pretrained(name),canvas=new OffscreenCanvas(image.width,image.height),ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0);
      const pixels=ctx.getImageData(0,0,image.width,image.height),raw=new RawImage(pixels.data,image.width,image.height,4);
      const input_points=[[[number(d.pointX,{min:0,max:100})/100*(image.width-1),number(d.pointY,{min:0,max:100})/100*(image.height-1)]]];
      progress(.65);const inputs=await processor(raw,{input_points}),output=await model(inputs);progress(.85);
      const masks=await processor.post_process_masks(output.pred_masks,inputs.original_sizes,inputs.reshaped_input_sizes),scores=Array.from(output.iou_scores.data),best=scores.indexOf(Math.max(...scores)),size=image.width*image.height,mask=masks[0].data;
      for(let i=0;i<size;i++)if(!mask[best*size+i])pixels.data[i*4+3]=0;
      ctx.putImageData(pixels,0,0);const blob=await canvas.convertToBlob({type:'image/png'});progress(1);return {blob,preview:blob,width:image.width,height:image.height};
    }finally{await model.dispose();}
  }finally{image.close();}
}
