import {calculateSubnet} from './subnet.js';

const endpoints={4:'https://api.ipify.org?format=json',6:'https://api6.ipify.org?format=json'};

export function normalizeAddress(value,version){
  if(typeof value!=='string'||value.includes('/'))throw Error('invalidIP');
  const parsed=calculateSubnet(value);
  if(parsed.version!==version)throw Error('invalidIP');
  return {ip:parsed.address,version:parsed.version};
}

export async function probeAddress(version,fetcher=fetch){
  if(!endpoints[version])throw Error('invalidIP');
  const response=await fetcher(endpoints[version],{
    cache:'no-store',credentials:'omit',mode:'cors',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(6000),
  });
  if(!response.ok)throw Error('apiError');
  const result=await response.json();
  return normalizeAddress(result.ip,version);
}
