import {scryptSync, randomBytes, randomUUID, createHash, timingSafeEqual} from 'node:crypto';
import {Buffer} from 'node:buffer';

const TTL=28800;
const REMEMBER_TTL=30*24*60*60;
const sha=value=>createHash('sha256').update(value).digest('hex');
const token=()=>randomBytes(32).toString('hex');
const now=()=>Math.floor(Date.now()/1000);
class Failure extends Error {constructor(status,message){super(message);this.status=status;}}
const fail=(status,message)=>{throw new Failure(status,message);};
const equal=(a,b)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
export function hashPassword(password,salt=randomBytes(16).toString('hex')) {
  if(typeof password!=='string'||password.length<1||password.length>128)fail(422,'Enter a non-empty password, up to 128 characters.');
  // OWASP alternative with a smaller memory footprint for the Worker runtime.
  return `scrypt:32768:8:3:${salt}:`+scryptSync(password,Buffer.from(salt,'hex'),64,{N:32768,r:8,p:3,maxmem:64*1024*1024}).toString('hex');
}
const dummy='scrypt:32768:8:3:'+'00'.repeat(16)+':'+'00'.repeat(64);
export async function hashForRequest(password,env,salt=randomBytes(16).toString('hex')){
  if(typeof password!=='string'||password.length<1||password.length>128)fail(422,'Enter a non-empty password, up to 128 characters.');
  if(!env.KDF_SERVICE_URL){
    if(env.LOCAL_AUTH_TEST==='true')return hashPassword(password,salt);
    fail(503,'Password service is not configured.');
  }
  const url=new URL(env.KDF_SERVICE_URL);
  if(url.protocol!=='https:'&&!(env.LOCAL_AUTH_TEST==='true'&&['localhost','127.0.0.1'].includes(url.hostname)))fail(503,'Password service requires HTTPS.');
  if(!env.KDF_SERVICE_SECRET||env.KDF_SERVICE_SECRET.length<64)fail(503,'Password service is not configured.');
  const result=await fetch(url,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json','Authorization':`Bearer ${env.KDF_SERVICE_SECRET}`},body:JSON.stringify({password,salt})});
  if(!result.ok)fail(503,'Password service is temporarily unavailable.');
  const data=await result.json();
  if(typeof data.hash!=='string'||!new RegExp(`^scrypt:32768:8:3:${salt}:[a-f0-9]{128}$`).test(data.hash))fail(503,'Password service returned an invalid result.');
  return data.hash;
}
async function checkPassword(password,stored,env){
  if(!/^scrypt:32768:8:3:[a-f0-9]{32}:[a-f0-9]{128}$/.test(stored))fail(503,'Account credentials require administrator recovery.');
  return equal(await hashForRequest(password,env,stored.split(':')[4]),stored);
}
function publicUser(user){return Object.fromEntries(['id','name','email','role','status'].map(key=>[key,user[key]]));}
function cookies(request){return Object.fromEntries((request.headers.get('cookie')||'').split(';').map(x=>x.trim().split('=')).filter(x=>x.length===2));}
function origin(request,env){
  if(!env.APP_ORIGIN)fail(503,'Application origin is not configured.');
  if(request.headers.get('origin')!==env.APP_ORIGIN)fail(403,'Request origin is not permitted.');
}
async function json(request,max=16384){
  if(!request.headers.get('content-type')?.startsWith('application/json'))fail(415,'JSON body required.');
  const reader=request.body?.getReader();if(!reader)fail(400,'Request body required.');
  let size=0;const chunks=[];
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();fail(413,'Request is too large.');}chunks.push(value);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{fail(400,'Invalid JSON.');}
}
function credentials(body){
  const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
  if(email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email))fail(422,'Enter a valid email address.');
  if(typeof body.password!=='string'||!body.password.length||body.password.length>128)fail(422,'Enter a password, up to 128 characters.');
  return email;
}
async function throttle(db,request,action,email){
  // CF-Connecting-IP is supplied by Cloudflare at the edge. Local tests use a fixed peer.
  const peer=request.headers.get('cf-connecting-ip')||'local';const timestamp=now();
  const keys=[`${action}:ip:${peer}`,`${action}:email:${email}`];
  const results=await db.batch(keys.map(key=>db.prepare(`INSERT INTO sgl_auth_attempts(key,count,expires) VALUES (?,1,?)
    ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires<=? THEN 1 ELSE count+1 END,
    expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING count`).bind(sha(key),timestamp+900,timestamp,timestamp)));
  if(results.some((result,i)=>result.results[0].count>(i===0?30:8)))fail(429,'Too many attempts. Try again in 15 minutes.');
}
// Login has a separate failure-only window. Legacy "login" counters also
// contained successful attempts and cannot be reused for this policy.
async function checkLoginFailures(db,request,email){
  const peer=request.headers.get('cf-connecting-ip')||'local';
  const keys=[`login-failure:ip:${peer}`,`login-failure:email:${email}`];
  const results=await db.batch(keys.map(key=>db.prepare('SELECT count,expires FROM sgl_auth_attempts WHERE key=?').bind(sha(key))));
  if(results.some((result,i)=>result.results.some(row=>row.expires>now() && row.count>=(i===0?30:8))))
    fail(429,'Too many failed login attempts. Try again in 15 minutes.');
}
async function current(db,request,env,admin=false){
  const cookie=cookies(request)[new URL(request.url).protocol==='https:'?'__Host-sgl_session':'sgl_session']||'';
  const user=await db.prepare(`SELECT a.*,s.csrf FROM sgl_accounts a JOIN sgl_sessions s ON s.user_id=a.id
    WHERE s.digest=? AND s.expires>? AND a.status='approved'`).bind(sha(cookie),now()).first();
  if(!user)fail(401,'Please sign in again.');
  if(!['GET','HEAD','OPTIONS'].includes(request.method)){
    origin(request,env);if(!equal(request.headers.get('x-csrf-token')||'',user.csrf))fail(403,'Session verification failed. Refresh and try again.');
  }
  if(admin&&user.role!=='admin')fail(403,'Administrator access is required.');
  return user;
}
function sessionCookie(request,value,maxAge=TTL){
  const url=new URL(request.url),secure=url.protocol==='https:';
  if(!secure&&!['localhost','127.0.0.1'].includes(url.hostname))fail(503,'HTTPS is required.');
  return `${secure?'__Host-sgl_session':'sgl_session'}=${value}; Path=/; HttpOnly; SameSite=Strict${maxAge===null?'':`; Max-Age=${maxAge}`}${secure?'; Secure':''}`;
}
function response(data,status=200,headers={}){return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});}
async function handler(request,env){
  if(env.LOCAL_AUTH_TEST==='true'&&!['localhost','127.0.0.1'].includes(new URL(request.url).hostname))fail(503,'Local test configuration cannot serve public requests.');
  const db=env.DB;if(!db)fail(503,'Database is not connected.');
  const path=new URL(request.url).pathname,method=request.method;
  // Only the same-origin Vercel gateway is allowed to call this deployed API.
  if(env.LOCAL_AUTH_TEST!=='true'||env.GATEWAY_SECRET){
    if(!env.GATEWAY_SECRET||env.GATEWAY_SECRET.length<64)fail(503,'Application gateway is not configured.');
    if(!equal(request.headers.get('x-sgl-gateway')||'',env.GATEWAY_SECRET))fail(403,'Application gateway required.');
  }
  if(['/health','/api/health'].includes(path)&&method==='GET'){await db.prepare('SELECT 1').first();return response({ok:true,database:'connected',auth:'native',auth_mode:'native',auth_configured:true,local_unauthenticated_allowed:false,r2_configured:false,ai:{available:false,stock_suggestions_available:false},auth_writes_enabled:env.AUTH_WRITES_ENABLED==='true'});}
  const writes=['/api/auth/register','/api/auth/login','/api/auth/password'];
  if(writes.includes(path)&&method==='POST'){
    // Remains off until deployed hashing performance and the hosting plan are verified.
    if(env.AUTH_WRITES_ENABLED!=='true')fail(503,'Cloud sign-in is not enabled yet.');
    origin(request,env);
  }
  if(path==='/api/auth/register'&&method==='POST'){
    const body=await json(request),email=credentials(body);await throttle(db,request,'register',email);
    if(typeof body.name!=='string'||!body.name.trim()||body.name.length>100)fail(422,'Enter your name, up to 100 characters.');
    await db.prepare("INSERT OR IGNORE INTO sgl_accounts VALUES (?,?,?,?, 'operator','pending')").bind(randomUUID(),email,body.name.trim(),await hashForRequest(body.password,env)).run();
    return response({message:'Request received. An administrator must approve your account before you can sign in.'});
  }
  if(path==='/api/auth/login'&&method==='POST'){
    const body=await json(request),email=credentials(body);await checkLoginFailures(db,request,email);
    const user=await db.prepare('SELECT * FROM sgl_accounts WHERE email=?').bind(email).first();
    const valid=await checkPassword(body.password,user?.password_hash||dummy,env);
    if(!valid||!user){await throttle(db,request,'login-failure',email);fail(401,'Email or password is incorrect.');}
    if(user.status!=='approved'){await throttle(db,request,'login-failure',email);fail(403,'Your account is awaiting approval or access has been stopped. Contact your administrator.');}
    await checkLoginFailures(db,request,email);
    const remember=body.remember_me===true || body.remember_me==='true';
    const duration=remember?REMEMBER_TTL:TTL;
    const session=token(),csrf=token();
    const old=cookies(request);const oldToken=old.__Host_sgl_session||old['__Host-sgl_session']||old.sgl_session||'';
    await db.batch([
      db.prepare('DELETE FROM sgl_sessions WHERE expires<=? OR digest=?').bind(now(),sha(oldToken)),
      // Reset this account after a successful login, but never reset the shared
      // IP failure counter (a valid account must not erase other attack attempts).
      db.prepare('DELETE FROM sgl_auth_attempts WHERE key=?').bind(sha(`login-failure:email:${email}`)),
      db.prepare('INSERT INTO sgl_sessions SELECT ?,id,?,? FROM sgl_accounts WHERE id=? AND status=\'approved\'').bind(sha(session),csrf,now()+duration,user.id)
    ]);
    return response({user:publicUser(user),csrf},200,{'Set-Cookie':sessionCookie(request,session,remember?duration:null)});
  }
  if(path==='/api/auth/me'&&method==='GET'){
    const user=await current(db,request,env);return response({user:publicUser(user),csrf:user.csrf});
  }
  if(path==='/api/auth/logout'&&method==='POST'){
    await current(db,request,env);const all=cookies(request);
    await db.prepare('DELETE FROM sgl_sessions WHERE digest=?').bind(sha(all['__Host-sgl_session']||all.sgl_session||'')).run();
    return response({ok:true},200,{'Set-Cookie':sessionCookie(request,'',0)});
  }
  if(path==='/api/auth/users'&&method==='GET'){
    await current(db,request,env,true);const result=await db.prepare('SELECT id,email,name,role,status FROM sgl_accounts ORDER BY status,name LIMIT 1000').all();return response({users:result.results});
  }
  const userRoute=path.match(/^\/api\/auth\/users\/([a-zA-Z0-9-]+)$/);
  if(userRoute&&method==='POST'){
    const actor=await current(db,request,env,true),body=await json(request),id=userRoute[1];
    if(!['approved','rejected','disabled'].includes(body.status))fail(422,'Choose approve, reject or disable.');
    const target=await db.prepare('SELECT role FROM sgl_accounts WHERE id=?').bind(id).first();
    if(!target)fail(404,'Account not found.');if(target.role==='admin')fail(403,'Administrator accounts cannot be changed here.');
    await db.batch([
      db.prepare('UPDATE sgl_accounts SET status=? WHERE id=? AND role=\'operator\'').bind(body.status,id),
      db.prepare('DELETE FROM sgl_sessions WHERE user_id=?').bind(id),
      db.prepare('INSERT INTO sgl_access_audit VALUES (?,?,?,?,?)').bind(randomUUID(),actor.id,id,body.status,now())
    ]);return response({ok:true});
  }
  if(path==='/api/auth/password'&&method==='POST'){
    const user=await current(db,request,env),body=await json(request);await throttle(db,request,'password',user.email);
    if(typeof body.current_password!=='string'||!body.current_password.length||body.current_password.length>128||!await checkPassword(body.current_password,user.password_hash,env))fail(401,'Current password is incorrect.');
    const hashed=await hashForRequest(body.new_password,env);
    await db.batch([db.prepare('UPDATE sgl_accounts SET password_hash=? WHERE id=?').bind(hashed,user.id),db.prepare('DELETE FROM sgl_sessions WHERE user_id=?').bind(user.id)]);
    return response({ok:true},200,{'Set-Cookie':sessionCookie(request,'',0)});
  }
  if(path==='/api/cloud/request-mappings'&&method==='GET'){
    await current(db,request,env);
    const result=await db.prepare('SELECT flow,signature,columns_json FROM sgl_request_mappings').all();
    return response({mappings:result.results.map(row=>({flow:row.flow,signature:row.signature,columns:JSON.parse(row.columns_json)}))});
  }
  if(path==='/api/cloud/request-mappings'&&method==='POST'){
    await current(db,request,env);
    const {flow,sheet,header_row,headers,columns}=await json(request,32768);
    const serial=['barcode','month_end'].includes(flow);
    const short=(value,limit)=>typeof value==='string'&&value.trim()&&value.length<=limit;
    if((flow!=='sales_order'&&!serial)||!short(sheet,31)||!Number.isInteger(header_row)||header_row<1||header_row>20||
       !Array.isArray(headers)||!headers.length||headers.length>80||!headers.every(h=>short(h,150))||
       new Set(headers.map(h=>h.toLowerCase())).size!==headers.length||
       !columns||typeof columns!=='object'||Array.isArray(columns))fail(422,'Invalid request header mapping.');
    const entries=Object.entries(columns).sort(([a],[b])=>a.localeCompare(b));
    const required=['item code','req qty',...(serial?['serial']:[])];
    const allowed=[...required,'req location','approved no','route sq','job id','route','sales order no','customer name','comments'];
    const targets=entries.map(([,target])=>target);
    if(entries.some(([source,target])=>!headers.includes(source)||!allowed.includes(target)||
       (target==='approved no'&&/^(sales order (no|number)|order number)$/i.test(source)))||
       new Set(targets).size!==targets.length||!required.every(target=>targets.includes(target)))fail(422,'Invalid request column selection.');
    const signature=JSON.stringify([sheet,header_row,headers]);
    await db.prepare('INSERT OR IGNORE INTO sgl_request_mappings (flow,signature,columns_json) VALUES (?,?,?)')
      .bind(flow,signature,JSON.stringify(Object.fromEntries(entries))).run();
    return response({ok:true});
  }
  if(path==='/api/cloud/operations'&&method==='GET'){
    await current(db,request,env);
    const params=new URL(request.url).searchParams;
    const query=(params.get('job')||'').trim().slice(0,100),flow=params.get('flow')||'';
    const result=await db.prepare(
      'SELECT job_id,flow,route,status,updated_at FROM sgl_operation_summaries WHERE (? = \'\' OR flow = ?) AND instr(lower(job_id),lower(?)) > 0 ORDER BY updated_at DESC LIMIT 101'
    ).bind(flow,flow,query).all();
    return response({jobs:result.results.slice(0,100),more:result.results.length>100});
  }
  if(path==='/api/cloud/operations'&&method==='POST'){
    const user=await current(db,request,env),body=await json(request,8192);
    const {id,jobId,flow,route,status,updatedAt}=body;
    if(typeof id!=='string'||!/^[-a-zA-Z0-9]{1,100}$/.test(id)||
       typeof jobId!=='string'||!jobId.trim()||jobId.length>100||
       typeof route!=='string'||route.length>200||
       !['sales_order','barcode','month_end'].includes(flow)||
       !['draft','needs_review','ready_export','waiting_allocation','check_allocation','allocation_issues','allocation_ready','final'].includes(status)||
       typeof updatedAt!=='string'||!Number.isFinite(Date.parse(updatedAt)))fail(422,'Invalid job summary.');
    await db.prepare(`INSERT INTO sgl_operation_summaries(owner_id,draft_id,job_id,flow,route,status,updated_at)
      VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(owner_id,draft_id) DO UPDATE SET job_id=excluded.job_id,flow=excluded.flow,
      route=excluded.route,status=excluded.status,updated_at=excluded.updated_at
      WHERE excluded.updated_at >= sgl_operation_summaries.updated_at`
    ).bind(user.id,id,jobId.trim(),flow,route,status,new Date(updatedAt).toISOString()).run();
    return response({ok:true});
  }
  if(path==='/api/cloud/jobs'&&method==='GET'){
    const user=await current(db,request,env);
    const result=await db.prepare('SELECT id,job_number,route,status,created_at,updated_at FROM sgl_jobs WHERE owner_id=? ORDER BY updated_at DESC LIMIT 100').bind(user.id).all();return response({jobs:result.results});
  }
  if(path==='/api/cloud/jobs'&&method==='POST'){
    const user=await current(db,request,env),body=await json(request,65536),id=randomUUID();
    if(typeof body.job_number!=='string'||body.job_number.length>100||typeof body.route!=='string'||body.route.length>200)fail(422,'Enter a valid job number and route.');
    const metadata=JSON.stringify(body.metadata||{}),review=JSON.stringify(body.review||{});
    if(!['draft','outbound','final'].includes(body.status||'draft'))fail(422,'Invalid job status.');
    await db.prepare('INSERT INTO sgl_jobs(id,owner_id,job_number,route,status,metadata_json,review_json) VALUES (?,?,?,?,?,?,?)').bind(id,user.id,body.job_number,body.route,body.status||'draft',metadata,review).run();return response({id},201);
  }
  const jobRoute=path.match(/^\/api\/cloud\/jobs\/([a-zA-Z0-9-]+)$/);
  if(jobRoute&&method==='GET'){
    const user=await current(db,request,env),job=await db.prepare('SELECT * FROM sgl_jobs WHERE id=? AND owner_id=?').bind(jobRoute[1],user.id).first();
    if(!job)fail(404,'Job not found.');return response({job:{...job,metadata:JSON.parse(job.metadata_json),review:JSON.parse(job.review_json)}});
  }
  fail(404,'Not found.');
}
export default {async fetch(request,env){
  try{return await handler(request,env);}catch(error){
    if(env.LOCAL_AUTH_TEST==='true'&&!(error instanceof Failure))console.error('Local authentication test failure:',error.stack);
    return response({detail:error instanceof Failure?error.message:'The service could not complete this request.',...(env.LOCAL_AUTH_TEST==='true'?{test_error:String(error)}:{})},error.status||500);
  }
}};
