import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'ports');
if(typeof document!=='undefined')mountExtra('ports');
