import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'yaml-to-json');
if(typeof document!=='undefined')mountExtra('yaml-to-json');
