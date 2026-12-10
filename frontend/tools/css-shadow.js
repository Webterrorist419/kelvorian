import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'css-shadow');
if(typeof document!=='undefined')mountExtra('css-shadow');
