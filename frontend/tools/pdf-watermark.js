import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'pdf-watermark');
if(typeof document!=='undefined')mountExtra('pdf-watermark');
