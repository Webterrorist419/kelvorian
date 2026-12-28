export const languages = { en:'English', ru:'Русский', de:'Deutsch', es:'Español', fr:'Français', pt:'Português', tr:'Türkçe', pl:'Polski', id:'Bahasa Indonesia', hi:'हिन्दी', it:'Italiano' };
import {extraTools} from './extended/catalog.js';
export const categories = ['all','image','documents','network','developer','security','generators','electronics'];
export const tools = [
  {id:'qr',category:'generators',icon:'qr',local:true,tags:'qr code wifi url email'},
  {id:'convert',category:'image',icon:'image',local:true,tags:'png jpg jpeg webp convert'},
  {id:'compress',category:'image',icon:'compress',local:true,tags:'compress resize optimize image'},
  {id:'password',category:'security',icon:'key',local:true,tags:'password secure random'},
  {id:'json',category:'developer',icon:'code',local:true,tags:'json format validate minify'},
  {id:'subnet',category:'network',icon:'network',local:true,tags:'ip subnet ipv4 ipv6 cidr'},
  {id:'dns',category:'network',icon:'globe',local:false,tags:'dns domain a aaaa mx txt ns'},
  {id:'ssl',category:'security',icon:'shield',local:false,tags:'ssl tls certificate https'},
  {id:'speedtest',category:'network',icon:'speedtest',local:false,tags:'speedtest speed test ping jitter upload download скорость интернета спидтест пинг джиттер отдача'},
  {id:'ip',category:'network',icon:'pin',local:false,tags:'ip public address ipv4 ipv6'},
  {id:'random',category:'generators',icon:'shuffle',local:true,tags:'random number generator'},
  {id:'xray-config',category:'network',icon:'network',local:true,tags:'xray xhttp reality vless vmess trojan shadowsocks socks wireguard json'},
  ...extraTools,
];
