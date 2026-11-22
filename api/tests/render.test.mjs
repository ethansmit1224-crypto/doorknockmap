import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createHomeworksConnector} from '../homeworks-api.mjs';

const respond=(status,body)=>({ok:status>=200&&status<300,status,async json(){return body;}});
test('Render persistent-data directory stores OAuth state outside the app source', async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'d2d-render-code-'));
  const disk=await fs.mkdtemp(path.join(os.tmpdir(),'d2d-render-disk-'));
  t.after(async()=>{await fs.rm(root,{recursive:true,force:true});await fs.rm(disk,{recursive:true,force:true});});
  const connector=createHomeworksConnector({root,dataDir:disk,publicBaseUrl:'https://example.onrender.com',encryptionKey:crypto.randomBytes(32).toString('base64'),fetchImpl:async(url,opts)=>{
    if(url.endsWith('/oauth/register'))return respond(200,{client_id:'test-client-id'});
    if(url.endsWith('/oauth/token'))return respond(200,{access_token:'access-secret',refresh_token:'refresh-secret',expires_in:3600});
    return respond(200,{data:{__typename:'Query'}});
  }});
  const authUrl=new URL(await connector.authorizeUrl());
  await connector.handleCallback(new URLSearchParams({state:authUrl.searchParams.get('state'),code:'example-code'}));
  assert.equal((await connector.state()).authorized,true);
  assert.ok((await fs.stat(path.join(disk,'homeworks-client.json'))).isFile());
  const tokens=await fs.readFile(path.join(disk,'homeworks-tokens.enc'),'utf8');
  assert.ok(!tokens.includes('access-secret'));
  await assert.rejects(()=>fs.stat(path.join(root,'data','homeworks-tokens.enc')),{code:'ENOENT'});
});
