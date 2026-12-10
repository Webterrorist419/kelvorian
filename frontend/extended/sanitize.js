import DOMPurify from 'dompurify';
export function markdownHTML(html){
  return DOMPurify.sanitize(html,{USE_PROFILES:{html:true},FORBID_TAGS:['img','video','audio','source','iframe','object','embed','style','form','input','button','link','meta'],FORBID_ATTR:['style','srcset','autofocus'],ALLOW_DATA_ATTR:false});
}
export function sanitizeSVG(source){
  if(source.length>2*1024**2)throw Error('resourceLimit');
  const clean=DOMPurify.sanitize(source,{USE_PROFILES:{svg:true,svgFilters:true},FORBID_TAGS:['foreignObject','script','style','animate','animateMotion','animateTransform','set','image','use','a'],FORBID_ATTR:['style'],ALLOW_DATA_ATTR:false});
  const doc=new DOMParser().parseFromString(clean,'image/svg+xml'),root=doc.documentElement;
  if(root.localName!=='svg'||doc.querySelector('parsererror'))throw Error('invalidFile');
  for(const element of [root,...root.querySelectorAll('*')])for(const attr of [...element.attributes]){
    if(/href$/i.test(attr.name)||/url\(/i.test(attr.value)&&!/^url\(#[a-zA-Z_][\w.-]*\)$/.test(attr.value))element.removeAttribute(attr.name);
  }
  for(const attr of [...root.attributes])if(/^on/i.test(attr.name)||attr.name==='style')root.removeAttribute(attr.name);
  const view=root.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  const width=parseFloat(root.getAttribute('width'))||(view?.length===4?view[2]:300),height=parseFloat(root.getAttribute('height'))||(view?.length===4?view[3]:150);
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||width*height>12000000||width>8192||height>8192)throw Error('resourceLimit');
  root.setAttribute('width',String(width));root.setAttribute('height',String(height));root.setAttribute('xmlns','http://www.w3.org/2000/svg');
  return {svg:new XMLSerializer().serializeToString(root),width,height};
}
