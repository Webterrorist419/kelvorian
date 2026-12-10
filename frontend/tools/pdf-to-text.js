import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'pdf-to-text');
if(typeof document!=='undefined')mountExtra('pdf-to-text');
