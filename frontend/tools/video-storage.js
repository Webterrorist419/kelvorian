import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'video-storage');
if(typeof document!=='undefined')mountExtra('video-storage');
