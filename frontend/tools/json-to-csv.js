import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'json-to-csv');
if(typeof document!=='undefined')mountExtra('json-to-csv');
