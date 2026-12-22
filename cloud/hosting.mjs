import {scrypt,randomBytes,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
const derive=promisify(scrypt);
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const equal=(a,b)=>{const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&timingSafeEqual(x,y);};
const validSecret=secret=>typeof secret==='string'&&secret.length>=64;
function endpoint(value,env){
  const url=new URL(value);
  if(url.protocol!=='https:'&&!(env.LOCAL_AUTH_TEST==='true'&&url.protocol==='http:'&&['127.0.0.1','localhost'].includes(url.hostname)))throw Error('HTTPS required');
  if(url.username||url.password||url.search||url.hash)throw Error('Invalid service URL');
  return url;
}
async function json(request,limit=16384){
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw Error('JSON required');
  const reader=request.body?.getReader();if(!reader)throw Error('Body required');
  let size=0;const chunks=[];
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw Error('Request too large');}chunks.push(value);}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
let hashing=0;
export async function passwordService(request,env){
  if(request.method!=='POST')return reply({detail:'Not found.'},404);
  if(!validSecret(env.KDF_SERVICE_SECRET))return reply({detail:'Password service is not configured.'},503);
  if(!equal(request.headers.get('authorization'),`Bearer ${env.KDF_SERVICE_SECRET}`))return reply({detail:'Not permitted.'},403);
  let body;try{body=await json(request);}catch{return reply({detail:'Invalid request.'},400);}
  const {password}=body,salt=body.salt||randomBytes(16).toString('hex');
  if(typeof password!=='string'||!password.length||password.length>128||typeof salt!=='string'||!/[a-f0-9]{32}/.test(salt)||salt.length!==32)return reply({detail:'Invalid password input.'},422);
  // Bound memory per warm instance; callers retry manually when busy.
  if(hashing>=2)return reply({detail:'Password service is busy. Try again.'},503);
  hashing++;
  try{
    const digest=await derive(password,Buffer.from(salt,'hex'),64,{N:32768,r:8,p:3,maxmem:64*1024*1024});
    return reply({hash:`scrypt:32768:8:3:${salt}:${digest.toString('hex')}`});
  }catch{return reply({detail:'Password service is temporarily unavailable.'},503);}
  finally{hashing--;}
}
export async function gateway(request,env){
  const path=new URL(request.url).pathname;
  const sharedOperations=['/api/cloud/operations','/api/cloud/request-mappings'].includes(path)&&['GET','POST'].includes(request.method);
  const allowed=sharedOperations||(path==='/api/health'&&request.method==='GET')||
    (/^\/api\/auth\/(me|users)$/.test(path)&&request.method==='GET')||
    (/^\/api\/auth\/(register|login|logout|password|users\/[a-zA-Z0-9-]+)$/.test(path)&&request.method==='POST')||
    (/^\/api\/cloud\/jobs(?:\/[a-zA-Z0-9-]+)?$/.test(path)&&['GET','POST'].includes(request.method));
  if(!allowed)return reply({detail:'This endpoint is unavailable in browser processing mode.'},404);
  if(!env.WORKER_API_URL||!env.APP_ORIGIN||!validSecret(env.GATEWAY_SECRET))return reply({detail:'Cloud connection is not configured.'},503);
  let worker,origin;
  try{worker=endpoint(env.WORKER_API_URL,env);origin=endpoint(env.APP_ORIGIN,env).origin;}catch{return reply({detail:'Cloud connection is not configured.'},503);}
  if(!['GET','HEAD'].includes(request.method)&&request.headers.get('origin')!==origin)return reply({detail:'Request origin is not permitted.'},403);
  const headers=new Headers({'X-SGL-Gateway':env.GATEWAY_SECRET});
  for(const name of ['cookie','origin','x-csrf-token','content-type'])if(request.headers.has(name))headers.set(name,request.headers.get(name));
  // Cloudflare sees Vercel as its peer; keep the gateway-wide IP limit rather than trusting browser-supplied IP headers.
  try{
    let body;if(request.method==='POST')body=JSON.stringify(await json(request,65536));
    const upstream=await fetch(new URL(path+(path==='/api/cloud/operations'?new URL(request.url).search:''),worker),{method:request.method,headers,body,redirect:'error',signal:AbortSignal.timeout(25000)});
    const result=new Headers({'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    for(const cookie of upstream.headers.getSetCookie())result.append('Set-Cookie',cookie);
    return new Response(await upstream.arrayBuffer(),{status:upstream.status,headers:result});
  }catch{return reply({detail:'Cloud connection is temporarily unavailable. Try again.'},503);}
}
