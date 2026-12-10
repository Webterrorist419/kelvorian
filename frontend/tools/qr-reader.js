import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'qr-reader');
if(typeof document!=='undefined')mountExtra('qr-reader');
