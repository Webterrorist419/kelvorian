import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'csp');
if(typeof document!=='undefined')mountExtra('csp');
