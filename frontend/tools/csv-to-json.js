import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'csv-to-json');
if(typeof document!=='undefined')mountExtra('csv-to-json');
