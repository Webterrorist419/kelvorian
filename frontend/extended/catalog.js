export const extraGroups={
  image:['watermark','image-blur','image-rotate','svg-to-png','collage','gradient','pixelate','qr-reader','remove-background'],
  documents:['pdf-watermark','pdf-numbering','pdf-reorder','pdf-to-text','pdf-sign','ocr','csv-to-json','json-to-csv','csv-editor','markdown'],
  developer:['sql-formatter','css-formatter','js-formatter','yaml-to-json','css-shadow','cron','gitignore','robots','meta-tags','csp','htpasswd','nginx-generator'],
  network:['download-time','bandwidth','mtu','ports','ufw-generator','spf-generator','dmarc-generator','email-headers','mx-lookup'],
  security:['certificate-decoder'],
  electronics:['voltage-divider','led-resistor','circuit-calculator','battery-calculator','ups-calculator','electricity-cost','raid-calculator','video-storage','audio-size','ppi'],
};
export const extraTools=Object.entries(extraGroups).flatMap(([category,ids])=>ids.map(id=>({id,category,icon:category==='image'?'image':category==='security'?'shield':category==='network'?'network':category==='electronics'?'bolt':'code',local:id!=='mx-lookup',extra:true,tags:id.replaceAll('-',' ')})));
export const equivalents={'ipv6-calculator':'subnet',cidr:'subnet'};
