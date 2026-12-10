import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'css-formatter');
if(typeof document!=='undefined')mountExtra('css-formatter');
