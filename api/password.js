import {passwordService} from '../cloud/hosting.mjs';
import {serve} from '../cloud/node-adapter.mjs';
export default async function handler(req,res){return serve(req,res,passwordService,process.env);}
