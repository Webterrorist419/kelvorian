export function randomBelow(range, cryptoSource=globalThis.crypto) {
  range=BigInt(range);
  if(range<1n) throw new RangeError('range');
  if(range===1n)return 0n;
  const bits=(range-1n).toString(2).length, bytes=new Uint8Array(Math.ceil(bits/8));
  const mask=255>>>(bytes.length*8-bits);
  let value;
  do {cryptoSource.getRandomValues(bytes); bytes[0]&=mask;value=bytes.reduce((a,b)=>(a<<8n)+BigInt(b),0n);}while(value>=range);
  return value;
}
export function randomNumbers(min,max,count,{unique=false,sort=false}={}) {
  min=BigInt(min);max=BigInt(max);
  if(max<min||!Number.isSafeInteger(count)||count<1)throw new RangeError('range');
  const range=max-min+1n;
  if(unique&&BigInt(count)>range)throw new RangeError('unique');
  let values=[];
  if(unique){
    // Floyd's algorithm samples without replacement in O(count), even near exhaustion.
    const seen=new Set();
    for(let j=range-BigInt(count);j<range;j++) {const r=randomBelow(j+1n);seen.add(seen.has(r.toString())?j.toString():r.toString());}
    values=[...seen].map(v=>BigInt(v)+min);
    for(let i=values.length-1;i>0;i--){const j=Number(randomBelow(BigInt(i+1)));[values[i],values[j]]=[values[j],values[i]];}
  } else for(let i=0;i<count;i++)values.push(randomBelow(range)+min);
  return sort?values.sort((a,b)=>a<b?-1:a>b?1:0):values;
}
export const charsets={lower:'abcdefghijklmnopqrstuvwxyz',upper:'ABCDEFGHIJKLMNOPQRSTUVWXYZ',digits:'0123456789',symbols:'!@#$%^&*()-_=+[]{};:,.?/|~'};
export function generatePassword(length,options={lower:true,upper:true,digits:true,symbols:true},ambiguous=false) {
  const groups=Object.entries(charsets).filter(([k])=>options[k]).map(([,s])=>ambiguous?s.replace(/[Il1O0o|]/g,''):s);
  if(!groups.length||length<groups.length||!Number.isSafeInteger(length))throw new RangeError('password');
  const alphabet=groups.join(''); let password;
  // Reject entire candidates: uniform over passwords meeting every selected class.
  do {password=Array.from({length},()=>alphabet[Number(randomBelow(BigInt(alphabet.length)))]).join('');}
  while(!groups.every(g=>[...password].some(c=>g.includes(c))));
  return {password,entropy:Math.floor(length*Math.log2(alphabet.length))};
}
