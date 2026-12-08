import {imageForm,mountImageTool} from '../lib/image-tool.js';
export const render=l=>imageForm(l,false);
if(typeof document!=='undefined')mountImageTool(false);
