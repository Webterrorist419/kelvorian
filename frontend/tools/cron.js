import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'cron');
if(typeof document!=='undefined')mountExtra('cron');
