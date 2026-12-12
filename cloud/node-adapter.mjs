// Shared by Vercel Node functions and localhost integration tests. Never log bodies.
export async function serve(req,res,handler,env){
  try{
    const headers=new Headers();
    for(const [key,value] of Object.entries(req.headers))if(value!==undefined)headers.set(key,Array.isArray(value)?value.join(','):value);
    const publicOrigin=env.APP_ORIGIN||'http://127.0.0.1';
    const url=new URL(req.url,publicOrigin);
    const method=req.method||'GET';
    const hasBody=!['GET','HEAD'].includes(method);
    let body;
    if(hasBody){
      if(req.body!==undefined){body=typeof req.body==='string'||Buffer.isBuffer(req.body)?req.body:JSON.stringify(req.body);}
      else{
        let size=0;const chunks=[];
        for await(const chunk of req){size+=chunk.length;if(size>65536){res.writeHead(413,{'Cache-Control':'no-store'});res.end('Request is too large.');return;}chunks.push(chunk);}
        body=Buffer.concat(chunks);
      }
      if(Buffer.byteLength(body)>65536){res.writeHead(413,{'Cache-Control':'no-store'});res.end('Request is too large.');return;}
    }
    const response=await handler(new Request(url,{method,headers,...(hasBody?{body}:{})}),env);
    res.statusCode=response.status;
    for(const [name,value] of response.headers)if(name!=='set-cookie')res.setHeader(name,value);
    const cookies=response.headers.getSetCookie();if(cookies.length)res.setHeader('Set-Cookie',cookies);
    res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(503,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({detail:'The service is temporarily unavailable.'}));}
}
