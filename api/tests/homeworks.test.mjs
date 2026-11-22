import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createHomeworksConnector} from '../homeworks-api.mjs';
const response=(status,body)=>({ok:status>=200&&status<300,status,async json(){return body;}});

test('OAuth PKCE registration, callback, encrypted tokens, and GraphQL test without fake writes',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'d2d-connector-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const calls=[];
 const f=async(url,opts)=>{
  calls.push({url,method:opts.method,headers:opts.headers});
  if(url.endsWith('/oauth/register'))return response(200,{client_id:'example-client-id'});
  if(url.endsWith('/oauth/token'))return response(200,{access_token:'secret-access-token',refresh_token:'secret-refresh-token',expires_in:3600,token_type:'Bearer'});
  if(url.endsWith('/graphql'))return response(200,{data:{__typename:'Query'}});
  throw Error('Unexpected call to '+url);
 };
 const connector=createHomeworksConnector({root,publicBaseUrl:'http://127.0.0.1:8787',encryptionKey:crypto.randomBytes(32).toString('base64'),fetchImpl:f});
 const initial=await connector.state();assert.equal(initial.registered,false);assert.equal(initial.authorized,false);assert.equal(initial.canSubmit,false);
 const auth=await connector.authorizeUrl();const url=new URL(auth);
 assert.equal(url.origin,'https://api.home.works');assert.equal(url.pathname,'/oauth/authorize');
 assert.equal(url.searchParams.get('code_challenge_method'),'S256');assert.equal(url.searchParams.get('scope'),'openid company');
 assert.ok(url.searchParams.get('code_challenge'));assert.ok(url.searchParams.get('state'));
 await assert.rejects(()=>connector.handleCallback(new URLSearchParams('state=wrong&code=abc')),/OAuth session expired/);
 await connector.handleCallback(new URLSearchParams({state:url.searchParams.get('state'),code:'sample-code'}));
 const st=await connector.state();assert.equal(st.authorized,true);assert.equal(st.canSubmit,false);
 assert.equal((await connector.test()).ok,true);
 const file=await fs.readFile(path.join(root,'data','homeworks-tokens.enc'),'utf8');
 assert.equal(file.includes('secret-access-token'),false);assert.equal(file.includes('secret-refresh-token'),false);
 assert.equal(calls.some(x=>x.url.endsWith('/graphql')&&x.headers.Authorization==='Bearer secret-access-token'),true);
 await connector.disconnect();assert.equal((await connector.state()).authorized,false);
});

test('OAuth callback rejects unsolicited codes',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'d2d-connector-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const connector=createHomeworksConnector({root,publicBaseUrl:'http://localhost:8787',encryptionKey:crypto.randomBytes(32).toString('base64'),fetchImpl:async()=>response(200,{})});
 await assert.rejects(()=>connector.handleCallback(new URLSearchParams('code=unsolicited&state=invalid')),/OAuth session expired/);
});
