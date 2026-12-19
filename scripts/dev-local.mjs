// Start the complete app with loopback-only Worker/D1 services. Never deploys remotely.
import {execFileSync,spawn} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {hashPassword} from '../worker-proof/src/cloud.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const worker=path.join(root,'worker-proof'),wrangler=path.join(worker,'node_modules/wrangler/bin/wrangler.js');
const config='wrangler.hosting-test.jsonc',settings=JSON.parse(readFileSync(path.join(worker,config),'utf8'));
const persist=path.join(root,'tmp/antigravity-preview'),base='http://127.0.0.1:18790';
const env={...process.env,...settings.vars,SGL_LOCAL_PREVIEW:'true',PORT:'18790',WORKER_API_URL:'http://127.0.0.1:18789',WRANGLER_SEND_METRICS:'false'};
const check=process.argv.includes('--check'),children=[];
let stopping=false;
function stop(){
  if(stopping)return;stopping=true;
  for(const child of children){
    if(child.exitCode!==null||child.signalCode!==null)continue;
    if(process.platform==='win32'){
      // Wrangler launches another Node CLI, esbuild and workerd. Terminating
      // only its wrapper can leave executables locked during the next npm ci.
      try{execFileSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});}
      catch{child.kill();}
    }else child.kill();
  }
}
function cli(args){execFileSync(process.execPath,[wrangler,...args,'--config',config],{cwd:worker,env,stdio:'pipe'});}
function start(args,cwd=root){const child=spawn(process.execPath,args,{cwd,env,stdio:'inherit'});children.push(child);return child;}
try{
  if(!existsSync(wrangler)||!existsSync(path.join(root,'frontend/node_modules/typescript/bin/tsc')))
    throw Error('Install dependencies first: npm --prefix frontend ci   and   npm --prefix worker-proof ci');
  console.log('Building the TypeScript app…');
  execFileSync(process.execPath,[path.join(root,'frontend/node_modules/typescript/bin/tsc'),'-p',path.join(root,'frontend/tsconfig.json')],{cwd:root,env,stdio:'inherit'});
  execFileSync(process.execPath,[path.join(root,'frontend/node_modules/vite/bin/vite.js'),'build'],{cwd:path.join(root,'frontend'),env,stdio:'inherit'});
  mkdirSync(persist,{recursive:true});
  for(const file of ['schema.sql','cloud-schema.sql'])cli(['d1','execute','sgl-hosting-local','--local','--persist-to',persist,'--file',file]);
  const seed=path.join(persist,'preview-account.sql');
  // This published demo password is usable only in the isolated localhost store.
  // Preserve a password changed by the user during a previous local preview.
  writeFileSync(seed,`INSERT OR IGNORE INTO sgl_accounts VALUES ('local-preview-admin','preview@example.test','Local preview admin','${hashPassword('test')}','admin','approved');`);
  cli(['d1','execute','sgl-hosting-local','--local','--persist-to',persist,'--file',seed]);
  const api=start([wrangler,'dev','--local','--config',config,'--ip','127.0.0.1','--port','18789','--persist-to',persist],worker);
  const website=start([path.join(root,'scripts/preview.mjs')]);
  let ready=false;
  for(let attempt=0;attempt<120;attempt++){
    if(api.exitCode!==null||website.exitCode!==null)throw Error('A local service stopped. Check the terminal error above.');
    try{const health=await fetch(base+'/api/health');if(health.ok){ready=true;break;}}catch{}
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  if(!ready)throw Error('Local services did not become ready. Check whether ports 18789 and 18790 are already in use.');
  if(check){
    if(!(await fetch(base)).ok)throw Error('Frontend did not load.');
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({email:'preview@example.test',password:'test'})});
    const session=await login.json();if(!login.ok||session.user?.role!=='admin')throw Error('Local preview login failed. If its password was changed, use the normal launcher and your new password.');
    const cookie=login.headers.get('set-cookie').split(';')[0];
    const logout=await fetch(base+'/api/auth/logout',{method:'POST',headers:{Origin:base,'Content-Type':'application/json',Cookie:cookie,'X-CSRF-Token':session.csrf},body:'{}'});
    if(!logout.ok)throw Error('Local sign-out failed.');
    console.log('PASS: local launcher serves the frontend and supports administrator sign-in/sign-out. No remote database was changed.');
  }else{
    console.log(`\nOpen ${base}\nLocal test email: preview@example.test\nLocal test password: test (or your changed local password)\nLive Cloudflare data is not used. Stop with Ctrl+C.\n`);
    await new Promise(resolve=>{process.once('SIGINT',resolve);process.once('SIGTERM',resolve);for(const child of children)child.once('exit',()=>{if(!stopping)resolve();});});
  }
}catch(error){console.error(error.message);process.exitCode=1;}
finally{stop();}
