import {matchOrder} from './core.mjs';
import {outbound} from './outbound.mjs';

export default {
  async fetch(request,env){
    const url=new URL(request.url);
    // This prototype deliberately has no public deployment or customer-data endpoint.
    if(env.LOCAL_PROOF_ONLY!=='true'||!['localhost','127.0.0.1'].includes(url.hostname))return new Response('Local feasibility test only',{status:403});
    if(url.pathname==='/health')return Response.json({ok:true,prototype:true,runtime:'workerd',scope:'single-load whole-number NOS'});
    if(request.method!=='POST'||!['/match','/outbound'].includes(url.pathname))return new Response('Not found',{status:404});
    try{
      const body=await request.text();if(body.length>3000000)return new Response('Payload too large',{status:413});
      const input=JSON.parse(body);const started=performance.now();const result=matchOrder(input);
      if(url.pathname==='/match')return Response.json({...result,worker_elapsed_ms:performance.now()-started});
      return new Response(outbound(result,input.metadata),{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="SGL_worker_proof_outbound.xlsx"','X-Proof-Elapsed-Ms':String(performance.now()-started)}});
    }catch(error){return Response.json({error:error.message},{status:400});}
  }
};
