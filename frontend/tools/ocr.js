import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'ocr');
if(typeof document!=='undefined')mountExtra('ocr');
