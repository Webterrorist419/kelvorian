import {renderExtra,mountExtra} from '../extended/workbench.js';
export const render=l=>renderExtra(l,'led-resistor');
if(typeof document!=='undefined')mountExtra('led-resistor');
