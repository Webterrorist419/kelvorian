# Third-party components

All browser resources are served from this site. No external fonts, analytics or CDN scripts are loaded.

- Inter variable font: The Inter Project Authors; SIL Open Font License 1.1. Full license: `dist/assets/fonts/OFL.txt`.
- qrcode-generator 2.0.4: Kazuhiko Arase; MIT. Full license: `dist/assets/licenses/qrcode-generator.txt`.
- fflate 0.8.4: Arjun Barrett; MIT. Full license: `dist/assets/licenses/fflate.txt`.
- Xray key generation: `@noble/curves` 1.9.7 (X25519), `@noble/post-quantum` 0.4.1 (FIPS 203 ML-KEM-768) and `@noble/hashes` 1.8.0. Paul Miller and contributors; MIT. Licenses: `dist/assets/licenses/noble-{curves,post-quantum,hashes}.txt`.
- gifenc 1.0.3: Matt DesLauriers; MIT. Full license: `dist/assets/licenses/gifenc.txt`.
- UTIF.js 3.1.0: Photopea; MIT. Full license: `dist/assets/licenses/utif.txt`.
- pako 1.0.11 (TIFF decompression): Vitaly Puzrin and Andrey Tupitsin; MIT / Zlib. Full license: `dist/assets/licenses/pako.txt`.
- esbuild is a build-time dependency; MIT.

The optional IPv4 / IPv6 check sends requests directly to api.ipify.org, api64.ipify.org (fallback) and api6.ipify.org only after the visitor presses its button. No external scripts are loaded. The normal connection-address check uses the site's own API.

Backend packages and transitive dependencies retain their own licenses in the Python environment. No assets, tracking IDs or code from WTPN are distributed in Kelvorian.


## Каталог инструментов

- PDF.js and Tesseract.js / tessdata_fast: Apache-2.0. pdf-lib and fontkit: MIT.
- SlimSAM converted by Xenova, pinned in scripts/assets.lock.json: Apache-2.0. Transformers.js: Apache-2.0. ONNX Runtime: MIT.
- Noto Sans and Noto Sans Devanagari: SIL OFL 1.1. License files are included alongside the build.
- IP to Country Lite, December 2026: [IP Geolocation by DB-IP](https://db-ip.com), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The original database is decompressed for local lookup. The generated database remains on the backend.
- Other browser packages and their licenses are recorded in package-lock.json and copied to dist/assets/licenses.
