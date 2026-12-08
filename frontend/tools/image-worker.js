import {processImage} from '../lib/image-core.js';
self.onmessage=async({data:{file,options}})=>{try{self.postMessage(await processImage(file,options));}catch(e){self.postMessage({error:['invalidFile','encodingFailed'].includes(e.message)?e.message:'encodingFailed'});}};
