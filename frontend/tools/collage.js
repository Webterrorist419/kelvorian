import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'collage');
if(typeof document!=='undefined')mountExtra('collage');
