import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'watermark');
if(typeof document!=='undefined')mountExtra('watermark');
