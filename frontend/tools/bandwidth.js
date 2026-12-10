import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'bandwidth');
if(typeof document!=='undefined')mountExtra('bandwidth');
