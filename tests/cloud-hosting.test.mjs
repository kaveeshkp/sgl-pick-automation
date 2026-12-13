import assert from 'node:assert/strict';
import {test} from 'node:test';
import {hashPassword,hashForRequest} from '../worker-proof/src/cloud.mjs';
import {gateway,passwordService} from '../cloud/hosting.mjs';
import {adminSeed} from '../cloud/admin.mjs';
import routedGateway from '../api/gateway.js';
import {readFileSync} from 'node:fs';

const secret='synthetic-test-secret-'.repeat(4);
test('Vercel nested API rewrites reach the gateway with the original authenticated path',async()=>{
  const config=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8'));
  assert.equal(config.rewrites.find(rule=>rule.source==='/api/auth/:path*').destination,'/api/gateway?__sgl_path=auth/:path*');
  assert.equal(config.rewrites.find(rule=>rule.source==='/api/cloud/:path*').destination,'/api/gateway?__sgl_path=cloud/:path*');
  assert.equal(config.rewrites[0].source,'/api/internal/password');
  const saved=Object.fromEntries(['APP_ORIGIN','WORKER_API_URL','GATEWAY_SECRET'].map(key=>[key,process.env[key]]));
  Object.assign(process.env,{APP_ORIGIN:'https://app.example.test',WORKER_API_URL:'https://worker.example.test',GATEWAY_SECRET:secret});
  const original=globalThis.fetch;const captured=[];
  globalThis.fetch=async url=>{captured.push(String(url));return Response.json({detail:'Authentication required.'},{status:401});};
  try{
    for(const path of ['auth/me','auth/users/synthetic-id','cloud/jobs/synthetic-id']){
      const req={url:'/api/gateway?__sgl_path='+path,method:path==='auth/users/synthetic-id'?'POST':'GET',headers:{origin:'https://app.example.test','content-type':'application/json'},body:{status:'approved'}};
      const res={statusCode:0,setHeader(){},end(body){this.body=body;},writeHead(status){this.statusCode=status;}};
      await routedGateway(req,res);
      assert.equal(captured.at(-1),'https://worker.example.test/api/'+path);
      assert.equal(res.statusCode,401);
      assert.equal(JSON.parse(res.body).detail,'Authentication required.');
    }
  }finally{
    globalThis.fetch=original;
    for(const [key,value] of Object.entries(saved))if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
});
test('Node administrator setup escapes SQL input and stores only a salted hash',()=>{
  const sql=adminSeed('ADMIN@example.test',"Test O'Neil",'synthetic-password');
  assert.ok(sql.includes("Test O''Neil"));
  assert.ok(sql.includes("admin@example.test"));
  assert.ok(sql.includes('scrypt:32768:8:3:'));
  assert.ok(sql.includes("WHERE NOT EXISTS (SELECT 1 FROM sgl_accounts WHERE role='admin')"));
  assert.ok(!sql.includes('synthetic-password'));
  assert.throws(()=>adminSeed('bad','Name','a'));
  assert.throws(()=>adminSeed('test@example.test','Name',''));
});
const env={KDF_SERVICE_SECRET:secret};
const passwordRequest=(body,auth=secret)=>new Request('https://app.example.test/api/internal/password',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${auth}`},body:JSON.stringify(body)});
test('password service is private and keeps the established scrypt format',async()=>{
  assert.equal((await passwordService(passwordRequest({password:'a'},'incorrect'),env)).status,403);
  const salt='a1'.repeat(16);
  const result=await passwordService(passwordRequest({password:'a',salt}),env);
  assert.equal(result.status,200);
  assert.equal((await result.json()).hash,hashPassword('a',salt));
  assert.equal((await passwordService(passwordRequest({password:'',salt}),env)).status,422);
  assert.equal((await passwordService(passwordRequest({password:'a',salt:'bad'}),env)).status,422);
});
test('cloud hashing refuses an unconfigured service rather than using Worker CPU',async()=>{
  await assert.rejects(hashForRequest('a',{}),/not configured/);
  await assert.rejects(hashForRequest('a',{KDF_SERVICE_URL:'http://evil.test',KDF_SERVICE_SECRET:secret}),/HTTPS/);
});
test('gateway refuses unsupported endpoints, cross-origin writes and insecure upstreams',async()=>{
  const config={APP_ORIGIN:'https://app.example.test',WORKER_API_URL:'https://worker.example.test',GATEWAY_SECRET:secret};
  assert.equal((await gateway(new Request('https://app.example.test/api/export/sales_order'),config)).status,404);
  assert.equal((await gateway(new Request('https://app.example.test/api/auth/login',{method:'POST',headers:{Origin:'https://evil.test'}}),config)).status,403);
  assert.equal((await gateway(new Request('https://app.example.test/api/health'),{...config,WORKER_API_URL:'http://worker.example.test'})).status,503);
});
test('gateway forwards trusted service credentials and preserves secure first-party cookies',async()=>{
  const original=globalThis.fetch;let captured;
  globalThis.fetch=async(url,options)=>{
    captured={url:String(url),...options};
    return Response.json({user:{id:'synthetic'}},{headers:{'Set-Cookie':'__Host-sgl_session=synthetic; Path=/; HttpOnly; Secure; SameSite=Strict'}});
  };
  try{
    const request=new Request('https://app.example.test/api/auth/login',{method:'POST',headers:{Origin:'https://app.example.test','Content-Type':'application/json','X-SGL-Gateway':'forged','Authorization':'browser-value'},body:JSON.stringify({email:'test@example.test',password:'a'})});
    const result=await gateway(request,{APP_ORIGIN:'https://app.example.test',WORKER_API_URL:'https://worker.example.test',GATEWAY_SECRET:secret});
    assert.equal(captured.url,'https://worker.example.test/api/auth/login');
    assert.equal(captured.headers.get('X-SGL-Gateway'),secret);
    assert.equal(captured.headers.get('Authorization'),null);
    assert.match(result.headers.get('set-cookie'),/__Host-sgl_session=.*HttpOnly; Secure; SameSite=Strict/);
    assert.equal(result.headers.get('cache-control'),'no-store');
  }finally{globalThis.fetch=original;}
});
