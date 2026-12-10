import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'pdf-numbering');
if(typeof document!=='undefined')mountExtra('pdf-numbering');
