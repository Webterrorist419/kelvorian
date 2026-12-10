import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'js-formatter');
if(typeof document!=='undefined')mountExtra('js-formatter');
