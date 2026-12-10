import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'meta-tags');
if(typeof document!=='undefined')mountExtra('meta-tags');
