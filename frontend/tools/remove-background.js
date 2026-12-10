import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'remove-background');
if(typeof document!=='undefined')mountExtra('remove-background');
