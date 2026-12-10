let library;
export async function openPDF(file,runtime){
  if(!file||file.size>50*1024**2)throw Error('resourceLimit');
  library??=await import('pdfjs-dist/build/pdf.mjs');
  library.GlobalWorkerOptions.workerSrc=runtime+'/pdf/pdf.worker.min.mjs';
  const loading=library.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,enableXfa:false,disableFontFace:true,useSystemFonts:true,useWorkerFetch:false,wasmUrl:runtime+'/pdf/wasm/',standardFontDataUrl:runtime+'/pdf/standard_fonts/',cMapUrl:runtime+'/pdf/cmaps/',cMapPacked:true});
  let document;try{document=await loading.promise;}catch{throw Error('invalidFile');}
  if(document.numPages>100){await document.destroy();throw Error('resourceLimit');}
  return document;
}
export async function extractPDF(document,selected,progress=()=>{}){
  const pieces=[];for(const [index,number]of selected.entries()){
    const page=await document.getPage(number+1),content=await page.getTextContent();let text='';
    for(const item of content.items)if('str' in item)text+=item.str+(item.hasEOL?'\n':' ');
    pieces.push(text.trim());page.cleanup();progress((index+1)/selected.length);
  }return pieces.join('\n\n');
}
export async function thumbnail(document,index,maxWidth=160){
  const page=await document.getPage(index+1),base=page.getViewport({scale:1}),viewport=page.getViewport({scale:Math.min(maxWidth/base.width,320/base.height)}),canvas=Object.assign(window.document.createElement('canvas'),{width:Math.ceil(viewport.width),height:Math.ceil(viewport.height)});
  await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;page.cleanup();return canvas;
}
