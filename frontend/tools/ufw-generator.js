import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'ufw-generator');
if(typeof document!=='undefined')mountExtra('ufw-generator');
