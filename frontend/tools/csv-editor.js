import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'csv-editor');
if(typeof document!=='undefined')mountExtra('csv-editor');
