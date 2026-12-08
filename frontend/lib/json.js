export function transformJSON(source,indent=2){return JSON.stringify(JSON.parse(source),null,indent==='tab'?'\t':Number(indent));}
export function escapeHTML(value){return String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
export function highlightJSON(value){return escapeHTML(value).replace(/(&quot;(?:\\.|(?!&quot;).)*?&quot;)(\s*:)?|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b)/gi,(s,str,key,literal,num)=>`<span class="syntax-${str?(key?'key':'string'):literal?'literal':'number'}">${s}</span>`);}
