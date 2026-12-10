import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'electricity-cost');
if(typeof document!=='undefined')mountExtra('electricity-cost');
