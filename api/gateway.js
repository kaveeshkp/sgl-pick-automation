import {gateway} from '../cloud/hosting.mjs';
import {serve} from '../cloud/node-adapter.mjs';

// Plain Vercel Node functions need explicit rewrites for nested API paths.
export default async function handler(req,res){
  const url=new URL(req.url,'https://gateway.invalid');
  const path=req.query?.__sgl_path ?? url.searchParams.get('__sgl_path');
  if(typeof path!=='string'||! /^(auth|cloud)\/[a-zA-Z0-9/-]+$/.test(path)){
    res.writeHead(404,{'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(JSON.stringify({detail:'Not found.'}));return;
  }
  const filters=new URLSearchParams();
  if(path==='cloud/operations')for(const key of ['job','flow']){
    const value=req.query?.[key] ?? url.searchParams.get(key);
    if(typeof value==='string')filters.set(key,value);
  }
  req.url='/api/'+path+(filters.size?'?'+filters:'');
  return serve(req,res,gateway,process.env);
}
