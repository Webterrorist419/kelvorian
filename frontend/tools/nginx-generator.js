import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'nginx-generator');
if(typeof document!=='undefined')mountExtra('nginx-generator');
