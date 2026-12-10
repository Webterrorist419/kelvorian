const n=(name,value,label=name,unit='')=>({name,type:'number',value,label,unit});
const text=(name,value='',label=name)=>({name,type:'text',value,label});
const area=(name,value='',label=name)=>({name,type:'textarea',value,label});
const select=(name,options,value=options[0][0],label=name)=>({name,type:'select',options,value,label});
const check=(name,value=false,label=name)=>({name,type:'check',value,label});
const file=(name='file',accept='image/png,image/jpeg,image/webp,image/bmp',multiple=false,label='chooseFile')=>({name,type:'file',accept,multiple,label});
const source=(value='',accept='.txt')=>[area('text',value,'inputText'),file('textFile',accept,false,'import')];
const options=items=>items.map(x=>[x,'='+x]);
const positions=['top-left','top-center','top-right','center-left','center','center-right','bottom-left','bottom-center','bottom-right'].map(x=>[x,x]);
const position=()=>select('position',positions,'center');
const quality=()=>select('format',options(['PNG','JPEG','WebP']),'PNG');
const region=[n('x',25,'regionX','%'),n('y',25,'regionY','%'),n('width',50,'regionWidth','%'),n('height',50,'regionHeight','%')];
const signFields=[select('markKind',[['text','text'],['image','image']]),text('markText','Kelvorian','watermarkText'),file('markImage'),n('opacity',30,'opacity','%'),position(),n('fontSize',36,'fontSize','px')];
const pages=()=>text('pages','','pages');
const pdf=()=>file('file','application/pdf,.pdf');
const speed=[n('speed',100),select('speedUnit',options(['bps','kbps','Mbps','Gbps','B/s','MB/s','MiB/s']),'Mbps')];
const bytes=()=>select('sizeUnit',options(['B','kB','MB','GB','TB','KiB','MiB','GiB','TiB']),'GB');
const delimiter=()=>select('delimiter',[[',','=,'],[';','=;'],['\t','tab'],['|','=|']],',');
const indent=()=>select('indent',options(['2','4','8']),'2');
const spec=(kind,fields,note='localNote',extension='txt')=>({kind,fields,note,extension});
export const specs={
 'watermark':spec('image',[file(),...signFields,n('markSize',25,'markSize','%'),text('color','#d5b76a'),quality()],'imageLimit','png'),
 'image-blur':spec('image',[file(),...region,n('strength',15,'strength','px'),quality()],'imageLimit','png'),
 'image-rotate':spec('image',[file(),n('angle',90,'angle','°'),check('flipHorizontal'),check('flipVertical'),quality()],'imageLimit','png'),
 'svg-to-png':spec('image',[file('file','image/svg+xml,.svg'),n('targetWidth',800,'width','px'),n('targetHeight',0,'height','px'),n('scale',1)],'svgNote','png'),
 'collage':spec('image',[file('files',undefined,true),n('columns',2),n('cellWidth',400,'cellWidth','px'),n('cellHeight',300,'cellHeight','px'),n('gap',8,'gap','px'),text('background','#17140c'),quality()],'imageLimit','png'),
 'gradient':spec('generate',[select('mode',[['linear','linear'],['radial','radial']]),n('angle',90,'angle','°'),n('centerX',50,'centerX','%'),n('centerY',50,'centerY','%'),area('stops','#d5b76a 0\n#17140c 100')],'gradientNote','css'),
 'pixelate':spec('image',[file(),...region,n('block',12,'block','px'),quality()],'imageLimit','png'),
 'qr-reader':spec('image',[file()],'qrReaderNote','txt'),
 'remove-background':spec('segment',[file(),n('pointX',50,'pointX','%'),n('pointY',50,'pointY','%'),select('device',[['auto','automatic'],['wasm','=WASM']])],'segmentationNote','png'),
 'pdf-watermark':spec('pdf',[pdf(),...signFields,n('markSize',25,'markSize','%'),pages()],'pdfLimit','pdf'),
 'pdf-numbering':spec('pdf',[pdf(),n('start',1,'startNumber'),text('numberFormat','{n}','numberFormat'),position(),n('fontSize',16,'fontSize','px'),pages()],'pdfLimit','pdf'),
 'pdf-reorder':spec('pdf',[pdf(),text('order','','pageOrder')],'pdfLimit','pdf'),
 'pdf-to-text':spec('pdf',[pdf(),pages()],'scanNote','txt'),
 'pdf-sign':spec('pdf',[pdf(),file('signature'),n('page',1),n('x',65,'regionX','%'),n('y',80,'regionY','%'),n('markSize',25,'markSize','%')],'signatureNote','pdf'),
 'ocr':spec('ocr',[file(),select('language',[['eng','=English'],['ita','=Italiano'],['rus','=Русский'],['deu','=Deutsch'],['spa','=Español'],['fra','=Français'],['por','=Português'],['tur','=Türkçe'],['pol','=Polski'],['ind','=Bahasa Indonesia'],['hin','=हिन्दी']])],'ocrNote','txt'),
 'csv-to-json':spec('format',[...source('name,age\nAlice,30','.csv,text/csv'),delimiter(),check('headers',true)],'tableLimit','json'),
 'json-to-csv':spec('format',[...source('[{"name":"Alice","age":30}]','.json,application/json'),delimiter(),text('columns','','selectedColumns'),select('nested',[['json','=JSON'],['flatten','flatten']]),check('safeCSV',true)],'tableLimit','csv'),
 'csv-editor':spec('table',[...source('name,age\nAlice,30','.csv,text/csv'),delimiter(),check('safeCSV',true)],'tableLimit','csv'),
 'markdown':spec('markdown',source('# Kelvorian\n\n**Markdown**','.md,text/markdown'),'markdownNote','md'),
 'sql-formatter':spec('format',[...source('select id, name from users where id = 1;','.sql'),select('dialect',options(['sql','postgresql','mysql','sqlite','mariadb','bigquery','tsql'])),indent()],'textLimit','sql'),
 'css-formatter':spec('format',[...source('body{margin:0;color:#d5b76a}','.css'),indent()],'textLimit','css'),
 'js-formatter':spec('format',[...source('const values=[1,2,3];','.js,.mjs'),indent()],'codeNote','js'),
 'yaml-to-json':spec('format',source('name: Kelvorian\nfree: true','.yaml,.yml'),'yamlNote','json'),
 'css-shadow':spec('generate',[select('kind',[['box','boxShadow'],['text','textShadow']]),area('layers','0 4 12 0 #80611f'),check('inset')],'shadowNote','css'),
 'cron':spec('cron',[text('minute','*'),text('hour','*'),text('day','*'),text('month','*'),text('weekday','*'),text('timezone','Europe/Moscow')],'cronNote','txt'),
 'gitignore':spec('generate',[{name:'templates',type:'multiple',label:'templates',options:options(['Windows','macOS','Linux','Node','Python','Go','Rust','Java','DotNet','VSCode','JetBrains']),value:['Node','Windows']}],'localNote','gitignore'),
 'robots':spec('generate',[text('agent','*','userAgent'),area('allow','/'),area('disallow','/admin/\n/api/'),text('sitemap','','sitemap')],'robotsNote','txt'),
 'meta-tags':spec('generate',[text('title','Kelvorian'),area('description',''),text('canonical','https://example.com/'),text('imageURL','','imageURL'),text('siteName','Kelvorian')],'localNote','html'),
 'csp':spec('generate',[text('defaultSrc',"'self'"),text('scriptSrc',"'self'"),text('styleSrc',"'self'"),text('imgSrc',"'self' data:"),text('connectSrc',"'self'"),text('objectSrc',"'none'"),text('frameAncestors',"'none'")],'cspNote','txt'),
 'htpasswd':spec('hash',[text('username','admin'),text('password',''),n('cost',10)],'htpasswdNote','htpasswd'),
 'nginx-generator':spec('generate',[select('template',[['static','staticSite'],['proxy','reverseProxy'],['redirect','httpsRedirect']]),text('domain','example.com'),text('root','/var/www/site'),text('upstream','http://127.0.0.1:3000'),text('certificate','/etc/ssl/site/fullchain.pem'),text('privateKey','/etc/ssl/site/privkey.pem')],'nginxNote','conf'),
 'download-time':spec('calculate',[n('size',1,'fileSize'),bytes(),...speed],'networkEstimate'),
 'bandwidth':spec('calculate',[...speed,n('duration',1),select('timeUnit',options(['s','min','h']),'h')],'networkEstimate'),
 'mtu':spec('calculate',[n('link',1500,'linkMTU','B'),n('overhead',60,'overhead','B')],'mtuNote'),
 'ports':spec('ports',[text('query','443')],'portsNote'),
 'ufw-generator':spec('generate',[select('action',[['allow','allow'],['deny','deny'],['reject','reject']]),select('protocol',options(['tcp','udp'])),text('port','443'),text('source','','sourceNetwork')],'ufwNote','sh'),
 'spf-generator':spec('generate',[area('ip4',''),area('ip6',''),area('include',''),check('a'),check('mx'),select('policy',[['-all','fail'],['~all','softfail'],['?all','neutral']])],'spfNote'),
 'dmarc-generator':spec('generate',[text('domain','example.com'),select('policy',options(['none','quarantine','reject']),'none'),select('subPolicy',options(['none','quarantine','reject']),'none'),n('pct',100,'percentage','%'),text('rua','','aggregateEmail'),text('ruf','','forensicEmail'),select('adkim',[['r','relaxed'],['s','strict']]),select('aspf',[['r','relaxed'],['s','strict']])],'dmarcNote'),
 'email-headers':spec('headers',source('From: sender@example.com\nReturn-Path: <sender@example.com>\n','.eml,.txt'),'headersNote'),
 'certificate-decoder':spec('certificate',[area('text','','certificate'),file('file','.pem,.crt,.cer,.der')],'certificateNote'),
 'mx-lookup':spec('mx',[text('domain','example.com')],'mxNote'),
 'voltage-divider':spec('calculate',[select('solve',[['vout','voltageOut'],['r1','r1'],['r2','r2']]),n('vin',12,'voltageIn','V'),n('vout',5,'voltageOut','V'),n('r1',10000,'r1','Ω'),n('r2',10000,'r2','Ω')],'dividerNote'),
 'led-resistor':spec('calculate',[n('supply',12,'voltageIn','V'),n('vf',2,'forwardVoltage','V'),n('current',20,'current','mA'),n('leds',1,'ledCount')],'ledNote'),
 'circuit-calculator':spec('calculate',[select('component',[['resistor','resistors'],['capacitor','capacitors']]),select('topology',[['series','series'],['parallel','parallel']]),area('values','100, 220, 330')],'circuitNote'),
 'battery-calculator':spec('calculate',[n('voltage',3.7,'cellVoltage','V'),n('capacity',3,'cellCapacity','Ah'),n('series',3),n('parallel',2)],'batteryNote'),
 'ups-calculator':spec('calculate',[n('voltage',12,'voltage','V'),n('capacity',9,'capacity','Ah'),n('load',100,'load','W'),n('efficiency',85,'efficiency','%'),n('usable',80,'usable','%')],'upsNote'),
 'electricity-cost':spec('calculate',[n('power',1000,'power','W'),n('hours',4,'hoursPerDay','h'),n('days',30,'daysPerMonth'),n('tariff',6,'tariff'),select('currency',options(['RUB','USD','EUR','PLN','TRY','INR','IDR']),'RUB')],'electricityNote'),
 'raid-calculator':spec('calculate',[select('raid',options(['0','1','5','6','10']),'5'),n('disks',4),area('sizes','4'),select('unit',options(['TB','GB','TiB','GiB']),'TB')],'raidNote'),
 'video-storage':spec('calculate',[n('video',8,'videoBitrate','Mbps'),n('audio',128,'audioBitrate','kbps'),n('duration',60,'duration','min'),n('capacity',128,'capacity','GB')],'storageNote'),
 'audio-size':spec('calculate',[select('mode',[['pcm','=PCM'],['compressed','compressed']]),n('frequency',48000,'sampleRate','Hz'),select('depth',options(['8','16','24','32']),'16'),n('channels',2),n('duration',180,'duration','s'),n('bitrate',320,'bitrate','kbps')],'storageNote'),
 'ppi':spec('calculate',[n('width',1920,'width','px'),n('height',1080,'height','px'),n('diagonal',24,'diagonal','in')],'ppiNote'),
};
