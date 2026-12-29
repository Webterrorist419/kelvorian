import {spawn} from 'node:child_process';
const env={...process.env,KELVORIAN_PORT:process.env.KELVORIAN_PORT||'8080'};
const child=spawn('cargo',['run','--locked','--manifest-path','rust/Cargo.toml','--bin','kelvorian-api'],{env,stdio:'inherit'});
child.on('error',()=>{console.error('Install Rust and OpenSSL development files. See README.md.');process.exitCode=1;});
child.on('exit',code=>process.exit(code??1));
