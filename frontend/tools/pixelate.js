import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'pixelate');
if(typeof document!=='undefined')mountExtra('pixelate');
