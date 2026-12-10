import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'circuit-calculator');
if(typeof document!=='undefined')mountExtra('circuit-calculator');
