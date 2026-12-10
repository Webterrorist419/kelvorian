import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'gitignore');
if(typeof document!=='undefined')mountExtra('gitignore');
