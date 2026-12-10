import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'mx-lookup');
if(typeof document!=='undefined')mountExtra('mx-lookup');
