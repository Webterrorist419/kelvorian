import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'svg-to-png');
if(typeof document!=='undefined')mountExtra('svg-to-png');
