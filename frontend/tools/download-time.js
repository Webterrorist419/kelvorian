import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'download-time');
if(typeof document!=='undefined')mountExtra('download-time');
