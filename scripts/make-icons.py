"""Generate small local brand assets using only the standard library."""
import struct
import zlib
from pathlib import Path

def png(size):
    segments = [(20,17,20,47),(45,17,27,32),(27,32,45,47),(27,32,45,32)]
    background = (11,11,11)
    gold = (228,191,112)
    def distance(x,y,line):
        a,b,c,d=line; dx,dy=c-a,d-b
        t=max(0,min(1,((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy)))
        return ((x-a-t*dx)**2+(y-b-t*dy)**2)**.5
    rows=[]
    for y in range(size):
        row=bytearray([0])
        for x in range(size):
            u,v=(x+.5)*64/size,(y+.5)*64/size
            edge=max(0,min(1,(2.1-min(distance(u,v,s) for s in segments))*size/64+.5))
            rgb=[round(base+(highlight-base)*edge) for base,highlight in zip(background,gold)]
            row.extend([*rgb,255])
        rows.append(row)
    def chunk(kind,data):
        return struct.pack('!I',len(data))+kind+data+struct.pack('!I',zlib.crc32(kind+data)&0xffffffff)
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('!IIBBBBB',size,size,8,6,0,0,0))+chunk(b'IDAT',zlib.compress(b''.join(rows)))+chunk(b'IEND',b'')

if __name__=='__main__':
    dest=Path(__file__).resolve().parents[1]/'frontend'/'assets'
    for size in (192,512):
        (dest/f'icon-{size}.png').write_bytes(png(size))
    print('Created Kelvorian PWA icons.')
