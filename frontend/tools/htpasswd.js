import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'htpasswd');
if(typeof document!=='undefined')mountExtra('htpasswd');
