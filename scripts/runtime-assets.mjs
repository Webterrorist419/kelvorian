import {readFile,writeFile,mkdir,cp,readdir,rename} from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';

export async function prepareRuntime(out){
  const lock=await readFile('scripts/assets.lock.json'),version=createHash('sha256').update(lock).update(await readFile('scripts/runtime-assets.mjs')).update(await readFile('package-lock.json')).digest('hex').slice(0,16);
  const python=process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python';
  await new Promise((resolve,reject)=>{const child=spawn(python,['-X','utf8','scripts/fetch_assets.py'],{stdio:'inherit',windowsHide:true});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(Error('Не удалось подготовить локальные модели и данные.')));});
  const runtime=path.join(out,'assets/runtime',version);await mkdir(runtime,{recursive:true});
  for(const dir of ['fonts','tessdata','models'])await rename(path.join(out,'assets/runtime',dir),path.join(runtime,dir));
  await mkdir(path.join(runtime,'tesseract/core'),{recursive:true});
  await cp('node_modules/tesseract.js/dist/worker.min.js',path.join(runtime,'tesseract/worker.min.js'));
  for(const file of await readdir('node_modules/tesseract.js-core'))if(/lstm\.wasm(?:\.js)?$/.test(file))await cp('node_modules/tesseract.js-core/'+file,path.join(runtime,'tesseract/core',file));
  await mkdir(path.join(runtime,'ort'),{recursive:true});
  for(const file of await readdir('node_modules/onnxruntime-web/dist'))if(/^ort-wasm-simd-threaded(?:\.asyncify|\.jspi)?\.(?:mjs|wasm)$/.test(file))await cp('node_modules/onnxruntime-web/dist/'+file,path.join(runtime,'ort',file));
  await mkdir(path.join(runtime,'pdf'),{recursive:true});
  await cp('node_modules/pdfjs-dist/build/pdf.worker.min.mjs',path.join(runtime,'pdf/pdf.worker.min.mjs'));
  for(const dir of ['cmaps','standard_fonts','wasm'])await cp('node_modules/pdfjs-dist/'+dir,path.join(runtime,'pdf',dir),{recursive:true});
  const modules=await readdir('node_modules',{withFileTypes:true});
  for(const entry of modules){
    if(!entry.isDirectory()||entry.name.startsWith('.'))continue;
    const packages=entry.name.startsWith('@')?(await readdir('node_modules/'+entry.name)).map(name=>entry.name+'/'+name):[entry.name];
    for(const pkg of packages){
      const dir='node_modules/'+pkg;
      try{const license=(await readdir(dir)).find(file=>/^licen[cs]e(?:\.(?:md|txt))?$/i.test(file));if(license)await cp(dir+'/'+license,path.join(out,'assets/licenses',pkg.replaceAll('/','_')+'.txt'));}catch{}
    }
  }
  await writeFile(path.join(out,'assets/runtime-version.json'),JSON.stringify({version,models:'SlimSAM; tessdata_fast',licenses:'/THIRD_PARTY.txt'}));
  return '/assets/runtime/'+version;
}
