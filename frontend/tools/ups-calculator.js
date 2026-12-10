import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'ups-calculator');
if(typeof document!=='undefined')mountExtra('ups-calculator');
