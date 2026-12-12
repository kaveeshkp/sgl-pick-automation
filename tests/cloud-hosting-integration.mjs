// Synthetic localhost-only test: Vercel-style Node gateway -> workerd -> D1.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {execFileSync,spawn} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {gateway,passwordService} from '../cloud/hosting.mjs';
import {serve} from '../cloud/node-adapter.mjs';
import {hashPassword} from '../worker-proof/src/cloud.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const cwd=path.join(root,'worker-proof'),wrangler='node_modules/wrangler/bin/wrangler.js';
const config='wrangler.hosting-test.jsonc',persist=path.join(root,'tmp/hosting-integration');
const base='http://127.0.0.1:18790';
const env={LOCAL_AUTH_TEST:'true',APP_ORIGIN:base,WORKER_API_URL:'http://127.0.0.1:18789',GATEWAY_SECRET:'local-test-only-gateway-000000000000000000000000000000000000000000',KDF_SERVICE_SECRET:'local-test-only-password-00000000000000000000000000000000000000000'};
mkdirSync(persist,{recursive:true});
function cli(args){return execFileSync(process.execPath,[wrangler,...args,'--config',config],{cwd,stdio:'pipe',env:{...process.env,WRANGLER_SEND_METRICS:'false'}});}
for(const file of ['schema.sql','cloud-schema.sql'])cli(['d1','execute','sgl-hosting-local','--local','--persist-to',persist,'--file',file]);
const seed=path.join(persist,'admin.sql');
writeFileSync(seed,`INSERT OR REPLACE INTO sgl_accounts VALUES ('test-admin','admin@example.test','Synthetic admin','${hashPassword('test')}','admin','approved'); DELETE FROM sgl_auth_attempts;`);
cli(['d1','execute','sgl-hosting-local','--local','--persist-to',persist,'--file',seed]);
const server=createServer((req,res)=>serve(req,res,req.url.startsWith('/api/internal/password')?passwordService:gateway,env));
await new Promise(resolve=>server.listen(18790,'127.0.0.1',resolve));
const child=spawn(process.execPath,[wrangler,'dev','--local','--config',config,'--ip','127.0.0.1','--port','18789','--persist-to',persist],{cwd,stdio:['ignore','pipe','pipe'],env:{...process.env,WRANGLER_SEND_METRICS:'false'}});
// Retain no request/password logs; only a bounded startup tail for diagnosing failure.
let output='';for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{output=(output+chunk).slice(-2000);});
async function call(client,path,body,extra={}){
  const headers={Origin:base,...(body===undefined?{}:{'Content-Type':'application/json'}),...(client.cookie?{Cookie:client.cookie}:{}),...(client.csrf?{'X-CSRF-Token':client.csrf}:{}),...extra};
  const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
  const data=await response.json();const cookie=response.headers.get('set-cookie');
  if(cookie)client.cookie=cookie.split(';')[0];if(data.csrf)client.csrf=data.csrf;
  return {status:response.status,data,cookie};
}
try{
  let ready=false;
  for(let attempt=0;attempt<80;attempt++){
    try{if((await call({},'/api/health')).status===200){ready=true;break;}}catch{}
    if(child.exitCode!==null)throw Error('Local Worker stopped: '+output);
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  assert.ok(ready,'Local Worker startup failed: '+output);
  assert.equal((await fetch(env.WORKER_API_URL+'/api/health')).status,403,'Direct gateway bypass');
  assert.equal((await call({},'/api/internal/password',{password:'test',salt:'00'.repeat(16)})).status,403);
  const admin={},user={},email=`operator-${Date.now()}@example.test`;
  assert.equal((await call(user,'/api/auth/register',{email,password:'a',name:'Test operator'},{Origin:'https://evil.test'})).status,403);
  const registered=await call(user,'/api/auth/register',{email,password:'a',name:'Test operator'});
  assert.equal(registered.status,200,JSON.stringify(registered.data));
  assert.equal((await call(user,'/api/auth/login',{email,password:'a'})).status,403);
  const login=await call(admin,'/api/auth/login',{email:'admin@example.test',password:'test'});
  assert.equal(login.status,200);assert.match(login.cookie,/HttpOnly/);assert.match(login.cookie,/SameSite=Strict/);
  const target=(await call(admin,'/api/auth/users')).data.users.find(account=>account.email===email);
  assert.equal((await call(admin,`/api/auth/users/${target.id}`,{status:'approved'})).status,200);
  assert.equal((await call(user,'/api/auth/login',{email,password:'a'})).status,200);
  assert.equal((await call(user,'/api/auth/me')).data.user.email,email);
  assert.equal((await call(user,'/api/auth/users')).status,403);
  assert.equal((await call(user,'/api/auth/logout',{}, {'X-CSRF-Token':'wrong'})).status,403);
  assert.equal((await call(user,'/api/auth/password',{current_password:'a',new_password:'b'})).status,200);
  assert.equal((await call(user,'/api/auth/me')).status,401);
  assert.equal((await call(user,'/api/auth/login',{email,password:'b'})).status,200);
  assert.equal((await call(admin,`/api/auth/users/${target.id}`,{status:'disabled'})).status,200);
  assert.equal((await call(user,'/api/auth/me')).status,401);
  assert.equal((await call(admin,'/api/auth/logout',{})).status,200);
  assert.equal((await call(admin,'/api/auth/me')).status,401);
  console.log('PASS: Node gateway + private password service + workerd/D1: registration, approval, login, cookies, CSRF, roles, password rotation, disable and logout.');
}finally{
  child.kill();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
}
