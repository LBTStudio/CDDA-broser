import fs from 'fs';
const root='C:/Users/hanap/Documents/GitHub/CDDA-broser-arch';
const wf=fs.readFileSync(root+'/.github/workflows/build-and-release.yml','utf8');
const manual=fs.readFileSync(root+'/manual/build-and-release.yml','utf8');
if(wf!==manual){ console.error('DRIFT'); process.exit(1);} console.log('OK');
