import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'dmarc-generator');
if(typeof document!=='undefined')mountExtra('dmarc-generator');
