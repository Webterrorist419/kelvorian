import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'battery-calculator');
if(typeof document!=='undefined')mountExtra('battery-calculator');
