import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'spf-generator');
if(typeof document!=='undefined')mountExtra('spf-generator');
