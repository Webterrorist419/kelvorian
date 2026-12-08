import qrcode from 'qrcode-generator';
qrcode.stringToBytes=s=>Array.from(new TextEncoder().encode(s));
export function qrPayload(type,values){const value=String(values.content||'').trim();const escape=s=>String(s||'').replace(/[\\;,:"']/g,'\\$&');
  if(type==='wifi'){if(!values.ssid)throw Error('required');return `WIFI:T:${values.security||'WPA'};S:${escape(values.ssid)};P:${escape(values.password)};H:${Boolean(values.hidden)};;`;}
  if(!value)throw Error('required');
  if(type==='url'){let parsed;try{parsed=new URL(value);}catch{throw Error('invalidInput');}if(!['http:','https:'].includes(parsed.protocol))throw Error('invalidInput');return parsed.href;}
  if(type==='email'){if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))throw Error('invalidInput');return 'mailto:'+value;}
  if(type==='phone'){if(!/^\+?[\d\s().-]+$/.test(value))throw Error('invalidInput');return 'tel:'+value.replace(/[\s().-]/g,'');}
  return value;
}
export function createQR(payload,{correction='M',size=512,color='#111111',background='#ffffff'}={}){
  if(!/^#[\da-f]{6}$/i.test(color)||!/^#[\da-f]{6}$/i.test(background))throw Error('invalidInput');
  const qr=qrcode(0,correction);try{qr.addData(payload,'Byte');qr.make();}catch{throw Error('qrTooLong');}
  const n=qr.getModuleCount(),extent=n+8;let path='';for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(qr.isDark(r,c))path+=`M${c+4},${r+4}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${extent} ${extent}" shape-rendering="crispEdges"><path fill="${background}" d="M0 0h${extent}v${extent}H0z"/><path fill="${color}" d="${path}"/></svg>`;
}
