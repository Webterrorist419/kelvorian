import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'markdown');
if(typeof document!=='undefined')mountExtra('markdown');
