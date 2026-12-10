import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'pdf-reorder');
if(typeof document!=='undefined')mountExtra('pdf-reorder');
