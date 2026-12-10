import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'pdf-sign');
if(typeof document!=='undefined')mountExtra('pdf-sign');
