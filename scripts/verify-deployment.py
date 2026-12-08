"""Read-only deployment smoke check; no network calls except to the supplied site."""
import argparse
import json
import urllib.request

parser=argparse.ArgumentParser()
parser.add_argument('origin')
args=parser.parse_args()
origin=args.origin.rstrip('/')
for path in ('/en/','/ru/qr/','/manifest.webmanifest','/sw.js','/sitemap.xml','/robots.txt','/api/health','/api/ip'):
    with urllib.request.urlopen(origin+path,timeout=20) as response:
        assert response.status==200
        if path.startswith('/api/'):
            assert 'no-store' in response.headers['Cache-Control']
        print(response.status,path)
