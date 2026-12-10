const bad=()=>{throw Error('invalidInput');};
export function number(value,{min=-Infinity,max=Infinity,integer=false}={}){
  if(typeof value!=='number'&&(typeof value!=='string'||!value.trim()))bad();
  const n=Number(value);if(!Number.isFinite(n)||n<min||n>max||(integer&&!Number.isInteger(n)))bad();return n;
}
const pos=v=>number(v,{min:Number.MIN_VALUE}),nonneg=v=>number(v,{min:0}),whole=v=>number(v,{min:1,max:100000,integer:true});
export function numberList(text){const items=String(text).trim().split(/[\s,;]+/).filter(Boolean);if(!items.length||items.length>10000)bad();return items.map(pos);}
export const byteUnits={B:1,kB:1e3,MB:1e6,GB:1e9,TB:1e12,KiB:1024,MiB:1024**2,GiB:1024**3,TiB:1024**4};
export const speedUnits={bps:1,kbps:1e3,Mbps:1e6,Gbps:1e9,'B/s':8,'MB/s':8e6,'MiB/s':8*1024**2};
const multiplier=(map,key)=>map[key]||bad();
const r=(key,value,unit='')=>{if(typeof value==='number'&&!Number.isFinite(value))bad();return {key:'x.'+key,value,unit};};
export function calculate(tool,d){
  switch(tool){
    case 'voltage-divider':{
      const vin=pos(d.vin);let r1,r2,vout;
      if(d.solve==='vout'){r1=pos(d.r1);r2=pos(d.r2);vout=vin*r2/(r1+r2);}
      else{vout=number(d.vout,{min:Number.MIN_VALUE,max:vin});if(vout>=vin)bad();if(d.solve==='r1'){r2=pos(d.r2);r1=r2*(vin/vout-1);}else if(d.solve==='r2'){r1=pos(d.r1);r2=r1*vout/(vin-vout);}else bad();}
      return [r('voltageOut',vout,'V'),r('r1',r1,'Ω'),r('r2',r2,'Ω'),r('current',vin/(r1+r2)*1000,'mA')];
    }
    case 'led-resistor':{
      const delta=pos(d.supply)-pos(d.vf)*whole(d.leds),amps=pos(d.current)/1000;if(delta<=0)bad();
      return [r('resistance',delta/amps,'Ω'),r('power',delta*amps,'W'),r('recommendedPower',2*delta*amps,'W')];
    }
    case 'circuit-calculator':{
      const values=numberList(d.values);if(!['resistor','capacitor'].includes(d.component)||!['series','parallel'].includes(d.topology))bad();
      const sum=values.reduce((a,b)=>a+b,0),inverse=1/values.reduce((a,b)=>a+1/b,0);
      return [r(d.component==='resistor'?'resistance':'capacitance',(d.component==='resistor')===(d.topology==='series')?sum:inverse,d.component==='resistor'?'Ω':'µF')];
    }
    case 'battery-calculator':{
      const v=pos(d.voltage)*whole(d.series),ah=pos(d.capacity)*whole(d.parallel);return [r('voltage',v,'V'),r('capacity',ah,'Ah'),r('energy',v*ah,'Wh')];
    }
    case 'ups-calculator':{
      const wh=pos(d.capacity)*pos(d.voltage)*number(d.efficiency,{min:Number.MIN_VALUE,max:100})/100*number(d.usable,{min:Number.MIN_VALUE,max:100})/100;
      return [r('energy',wh,'Wh'),r('duration',wh/pos(d.load),'h'),r('duration',wh/pos(d.load)*3600,'s')];
    }
    case 'electricity-cost':{
      const kwh=nonneg(d.power)/1000*number(d.hours,{min:0,max:24}),tariff=nonneg(d.tariff),month=whole(d.days);if(month>31)bad();
      if(!/^[A-Z]{3}$/.test(d.currency))bad();return [r('dailyEnergy',kwh,'kWh'),r('dailyCost',kwh*tariff,d.currency),r('monthlyCost',kwh*tariff*month,d.currency),r('yearlyCost',kwh*tariff*365,d.currency)];
    }
    case 'raid-calculator':{
      const count=whole(d.disks),sizes=numberList(d.sizes);if(sizes.length!==1&&sizes.length!==count)bad();
      const smallest=Math.min(...sizes),kind=String(d.raid),minimum={'0':1,'1':2,'5':3,'6':4,'10':4}[kind];if(!minimum||count<minimum||(kind==='10'&&count%2))bad();
      const usable=kind==='0'?count:kind==='1'?1:kind==='5'?count-1:kind==='6'?count-2:count/2;
      return [r('usableCapacity',usable*smallest,d.unit),r('rawCapacity',sizes.length===1?count*sizes[0]:sizes.reduce((a,b)=>a+b,0),d.unit),r('toleratedFailures',kind==='0'?0:kind==='6'?2:1)];
    }
    case 'video-storage':{
      const bps=pos(d.video)*1e6+nonneg(d.audio)*1e3,seconds=pos(d.duration)*60;
      return [r('fileSize',bps*seconds/8/1e9,'GB'),r('fileSize',bps*seconds/8/1024**3,'GiB'),r('recordingTime',pos(d.capacity)*1e9*8/bps/3600,'h')];
    }
    case 'audio-size':{
      const bps=d.mode==='pcm'?pos(d.frequency)*whole(d.depth)*whole(d.channels):d.mode==='compressed'?pos(d.bitrate)*1000:bad(),bytes=bps*pos(d.duration);
      return [r('bitrate',bps/1000,'kbps'),r('fileSize',bytes/8/1e6,'MB'),r('fileSize',bytes/8/1024**2,'MiB')];
    }
    case 'ppi':{
      const ppi=Math.hypot(whole(d.width),whole(d.height))/pos(d.diagonal);return [r('density',ppi,'PPI'),r('pixelPitch',25.4/ppi,'mm')];
    }
    case 'download-time':{
      const seconds=pos(d.size)*multiplier(byteUnits,d.sizeUnit)*8/(pos(d.speed)*multiplier(speedUnits,d.speedUnit));
      return [r('duration',seconds,'s'),r('duration',seconds/60,'min'),r('duration',seconds/3600,'h')];
    }
    case 'bandwidth':{
      const seconds=pos(d.duration)*multiplier({s:1,min:60,h:3600},d.timeUnit),bytes=pos(d.speed)*multiplier(speedUnits,d.speedUnit)*seconds/8;
      return [r('dataVolume',bytes,'B'),r('dataVolume',bytes/1e9,'GB'),r('dataVolume',bytes/1024**3,'GiB')];
    }
    case 'mtu':{
      const link=number(d.link,{min:68,max:100000,integer:true}),overhead=number(d.overhead,{min:0,max:100000,integer:true});if(overhead>=link)bad();
      return [r('effectiveMTU',link-overhead,'B')];
    }
    default:bad();
  }
}
