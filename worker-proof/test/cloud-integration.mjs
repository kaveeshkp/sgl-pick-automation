// Disposable synthetic accounts in local D1 only. Never target a remote URL.
import assert from 'node:assert/strict';
import {hashPassword} from '../src/cloud.mjs';
import {writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const base='http://127.0.0.1:18789';
const password='test'; // Short passwords are deliberately allowed by the product requirement.
const hash=hashPassword(password);
writeFileSync('test/local-admin.sql',`INSERT OR REPLACE INTO sgl_accounts VALUES ('test-admin','admin@example.test','Synthetic admin','${hash}','admin','approved');`);
execFileSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','d1','execute','sgl-pick-test','--local','--config','wrangler.cloud.jsonc','--file','test/local-admin.sql'],{stdio:'pipe'});
const admin={},operator={},other={};
async function call(client,path,body,extra={}){
  const headers={Origin:base,...(body===undefined?{}:{'Content-Type':'application/json'}),...(client.cookie?{Cookie:client.cookie}:{}),...(client.csrf?{'X-CSRF-Token':client.csrf}:{}),...extra};
  const res=await fetch(base+path,{method:body===undefined?'GET':'POST',headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
  const data=await res.json();const cookie=res.headers.get('set-cookie');
  if(cookie)client.cookie=cookie.split(';')[0];if(data.csrf)client.csrf=data.csrf;
  return {status:res.status,data,cookie};
}
assert.equal((await call({},'/health')).status,200);
assert.equal((await call({},'/api/cloud/jobs')).status,401);
const email=`operator-${Date.now()}@example.test`;
assert.equal((await call(operator,'/api/auth/register',{email,password,name:'Synthetic operator'},{Origin:'https://evil.test'})).status,403);
assert.equal((await call(operator,'/api/auth/register',{email,password,name:'Synthetic operator'})).status,200);
assert.equal((await call(operator,'/api/auth/login',{email,password})).status,403);
const login=await call(admin,'/api/auth/login',{email:'admin@example.test',password});assert.equal(login.status,200);
assert.ok(login.cookie.includes('HttpOnly')&&login.cookie.includes('SameSite=Strict'));
const account=(await call(admin,'/api/auth/users')).data.users.find(user=>user.email===email);
assert.equal((await call(admin,`/api/auth/users/${account.id}`,{status:'approved'})).status,200);
assert.equal((await call(operator,'/api/auth/login',{email,password})).status,200);
assert.equal((await call(operator,'/api/auth/users')).status,403);
assert.equal((await call(operator,'/api/cloud/jobs',{job_number:'synthetic-1',route:'TEST'},{'X-CSRF-Token':'bad'})).status,403);
const saved=await call(operator,'/api/cloud/jobs',{job_number:'synthetic-1',route:'TEST',metadata:{test:true}});assert.equal(saved.status,201);
assert.equal((await call(operator,`/api/cloud/jobs/${saved.data.id}`)).data.job.job_number,'synthetic-1');
assert.equal((await call(admin,`/api/cloud/jobs/${saved.data.id}`)).status,404);
assert.equal((await call(admin,`/api/auth/users/${account.id}`,{status:'disabled'})).status,200);
assert.equal((await call(operator,'/api/auth/me')).status,401);
assert.equal((await call(admin,`/api/auth/users/${account.id}`,{status:'approved'})).status,200);
assert.equal((await call(operator,'/api/auth/login',{email,password})).status,200);
assert.equal((await call(operator,'/api/auth/password',{current_password:password,new_password:'new'})).status,200);
assert.equal((await call(operator,'/api/auth/me')).status,401);
assert.equal((await call(operator,'/api/auth/login',{email,password:'new'})).status,200);
assert.equal((await call(operator,'/api/auth/logout',{})).status,200);
assert.equal((await call(operator,'/api/auth/me')).status,401);
console.log('PASS: local workerd/D1 register, pending, approve, login, CSRF, admin isolation, job ownership, disable, password rotation, logout.');
