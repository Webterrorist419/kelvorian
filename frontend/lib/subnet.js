function ipv4(value){const p=value.split('.');if(p.length!==4||p.some(x=>!/^\d{1,3}$/.test(x)||Number(x)>255))throw new Error('invalidIP');return p.reduce((n,x)=>(n<<8n)+BigInt(x),0n);}
function ipv6(value){
  if(value.includes('%')||(value.match(/::/g)||[]).length>1)throw new Error('invalidIP');
  if(value.includes('.')){const i=value.lastIndexOf(':');const v=ipv4(value.slice(i+1));value=value.slice(0,i+1)+(v>>16n).toString(16)+':'+(v&65535n).toString(16);}
  const halves=value.split('::'),left=halves[0]?halves[0].split(':'):[],right=halves[1]?halves[1].split(':'):[];
  if([...left,...right].some(x=>!/^[\da-f]{1,4}$/i.test(x))|| (halves.length===1?left.length!==8:left.length+right.length>=8))throw new Error('invalidIP');
  const parts=halves.length===1?left:[...left,...Array(8-left.length-right.length).fill('0'),...right];
  return parts.reduce((n,x)=>(n<<16n)+BigInt('0x'+x),0n);
}
export function formatIP(value,version){
  if(version===4)return [24n,16n,8n,0n].map(n=>Number((value>>n)&255n)).join('.');
  const parts=Array.from({length:8},(_,i)=>((value>>BigInt((7-i)*16))&65535n).toString(16));
  let start=-1,len=0;for(let i=0;i<8;i++){if(parts[i]!=='0')continue;let j=i;while(j<8&&parts[j]==='0')j++;if(j-i>len){start=i;len=j-i;}i=j-1;}
  if(len<2)return parts.join(':');return parts.slice(0,start).join(':')+'::'+parts.slice(start+len).join(':');
}
export function expandIPv6(value){const address=ipv6(value);return Array.from({length:8},(_,i)=>((address>>BigInt((7-i)*16))&65535n).toString(16).padStart(4,'0')).join(':');}
export function calculateSubnet(input){
  const items=input.trim().split('/');if(items.length>2||!items[0])throw new Error('invalidIP');
  const version=items[0].includes(':')?6:4,bits=version===4?32:128;
  const prefix=items.length===1?bits:Number(items[1]);
  if((items.length===2&&!/^\d+$/.test(items[1]))||!Number.isInteger(prefix)||prefix<0||prefix>bits)throw new Error('invalidIP');
  const address=version===4?ipv4(items[0]):ipv6(items[0]);
  const count=1n<<BigInt(bits-prefix),full=(1n<<BigInt(bits))-1n,mask=full^(count-1n),network=address&mask,last=network+count-1n;
  const reserve=version===4&&prefix<31;
  return {version,prefix,address:formatIP(address,version),network:formatIP(network,version),mask:formatIP(mask,version),broadcast:reserve?formatIP(last,version):null,first:formatIP(network+(reserve?1n:0n),version),last:formatIP(last-(reserve?1n:0n),version),count:count.toString(),hosts:(count-(reserve?2n:0n)).toString(),cidr:formatIP(network,version)+'/'+prefix};
}
