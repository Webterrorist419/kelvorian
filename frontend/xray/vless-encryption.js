import {x25519} from '@noble/curves/ed25519';
import {ml_kem768} from '@noble/post-quantum/ml-kem';

const method='mlkem768x25519plus';
const looks=['native','xorpub','random'];
const failure=field=>Object.assign(Error('encryptionInvalid'),{field});
const base64url=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');

function decode(value, sizes, field){
  if(!/^[A-Za-z0-9_-]+$/.test(value)||!sizes.some(size=>Math.ceil(size*4/3)===value.length))throw failure(field);
  const bytes=Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')), c=>c.charCodeAt(0));
  if(base64url(bytes)!==value)throw failure(field);
  return bytes;
}

export function parseEncryption(value, side){
  const server=side==='server', field=server?'decryption':'encryption';
  if(value==='none')return null;
  if(typeof value!=='string'||value.length>16384)throw failure(field);
  const [name,look,time,...parts]=value.split('.');
  if(name!==method||!looks.includes(look)||!parts.length)throw failure(field);
  if(server){
    if(!/^\d{1,9}(?:-\d{1,9})?s$/.test(time))throw failure(field);
    const [min,max=min]=time.slice(0,-1).split('-').map(Number);
    if(max<min)throw failure(field);
  }else if(!['0rtt','1rtt'].includes(time))throw failure(field);
  let paddingBytes=0, paddingCount=0;
  while(parts[0]?.length<20){
    const part=parts.shift();
    if(!/^\d{1,3}-\d{1,7}-\d{1,7}$/.test(part))throw failure(field);
    const [probability,min,max]=part.split('-').map(Number);
    if(probability>100||max<min||(!paddingCount&&(probability!==100||min<35)))throw failure(field);
    if(paddingCount++%2===0)paddingBytes+=max;
  }
  if(!parts.length||paddingBytes>65553)throw failure(field);
  const keys=parts.map(key=>decode(key,server?[32,64]:[32,1184],field));
  if(!server){
    for(const key of keys){
      try{
        // Validate the public key with the corresponding primitive. No derived value is used.
        if(key.length===32)x25519.getSharedSecret(new Uint8Array(32).fill(1),key).fill(0);
        else ml_kem768.encapsulate(key,new Uint8Array(32)).sharedSecret.fill(0);
      }catch{throw failure(field);}
    }
  }
  return {look,keys};
}

function derivePublic(secret){
  if(secret.length===32)return x25519.getPublicKey(secret);
  const keys=ml_kem768.keygen(secret);
  keys.secretKey.fill(0);
  return keys.publicKey;
}

export function validateEncryptionPair(server,client){
  if(!server&&!client)return;
  if(!server||!client||server.look!==client.look||server.keys.length!==client.keys.length||
    server.keys.some((key,i)=>base64url(derivePublic(key))!==base64url(client.keys[i]))){
    throw Object.assign(Error('encryptionMismatch'),{field:'encryption'});
  }
}

export function generateEncryptionPair(authentication){
  if(!['x25519','mlkem768'].includes(authentication))throw Error('encryptionInvalid');
  const secret=crypto.getRandomValues(new Uint8Array(authentication==='x25519'?32:64));
  try{
    return {
      decryption:[method,'native','600s',base64url(secret)].join('.'),
      encryption:[method,'native','0rtt',base64url(derivePublic(secret))].join('.'),
    };
  }finally{secret.fill(0);}
}
