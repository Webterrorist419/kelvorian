import {existsSync} from 'node:fs';
import {spawn} from 'node:child_process';
const python=process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python';
if(!existsSync(python)){console.error('Create .venv and install requirements first. See README.md or run scripts/serve.ps1 on Windows.');process.exit(1);}
const child=spawn(python,process.argv.slice(2),{stdio:'inherit',windowsHide:true});
child.on('error',error=>{console.error(error.message);process.exit(1);});
child.on('exit',code=>process.exit(code??0));
