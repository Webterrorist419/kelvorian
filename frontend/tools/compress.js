import {imageForm,mountImageTool} from '../lib/image-tool.js';
export const render=l=>imageForm(l,true);
if(typeof document!=='undefined')mountImageTool(true);
