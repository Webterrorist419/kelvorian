import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'email-headers');
if(typeof document!=='undefined')mountExtra('email-headers');
