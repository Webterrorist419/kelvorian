import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'mtu');
if(typeof document!=='undefined')mountExtra('mtu');
