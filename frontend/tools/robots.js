import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'robots');
if(typeof document!=='undefined')mountExtra('robots');
