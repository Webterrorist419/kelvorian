import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'sql-formatter');
if(typeof document!=='undefined')mountExtra('sql-formatter');
