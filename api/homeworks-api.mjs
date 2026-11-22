/**
 * Official HOMEWORKS API connector: OAuth 2.1 + PKCE, encrypted token storage,
 * refresh-token rotation, authenticated GraphQL transport, and operator-supplied
 * VERIFIED GraphQL operations. Homeworks production schema introspection is
 * disabled; this module deliberately DOES NOT fabricate mutation signatures.
 * No credentials are passed to the browser.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const BASE='https://api.home.works';
const GRAPHQL=BASE+'/graphql';
const b64url=x=>Buffer.from(x).toString('base64url');
const sha=x=>crypto.createHash('sha256').update(x).digest();
const validId=x=>typeof x==='string'&&/^[a-zA-Z0-9.-]{10,90}$/.test(x);
const clone=x=>JSON.parse(JSON.stringify(x));

function parseEncryptionKey(value){
 if(!value)return null;
 const key=/^[a-fA-F0-9]{64}$/.test(value)?Buffer.from(value,'hex'):Buffer.from(value,'base64');
 if(key.length!==32)throw Error('D2D_TOKEN_ENCRYPTION_KEY must be 32 bytes (base64 or hex)');
 return key;
}
function checkPublicBase(url){
 const u=new URL(url);
 if(u.username||u.password||u.search||u.hash||u.pathname!=='/'||!['http:','https:'].includes(u.protocol))throw Error('D2D_PUBLIC_BASE_URL must be an origin (no path or query)');
 if(u.protocol!=='https:'&&!['localhost','127.0.0.1','::1'].includes(u.hostname))throw Error('HTTPS is required for non-local OAuth redirects');
 return u.origin;
}
function pathValue(source,expression){
 if(typeof expression!=='string'||!expression.startsWith('$'))return clone(expression);
 const dot=expression.slice(1);
 if(!/^(payload|customerId|propertyId|estimateId|estimate)(\.[a-zA-Z_][a-zA-Z0-9_]*|\.[0-9]+)*$/.test(dot))throw Error('Unknown operation mapping: '+expression);
 const got=dot.split('.').reduce((value,part)=>value?.[part],source);
 if(got===undefined)throw Error('Missing data needed by GraphQL mapping: '+expression);
 return got;
}
function resolveTemplate(obj,context){
 if(Array.isArray(obj))return obj.map(x=>resolveTemplate(x,context));
 if(obj&&typeof obj==='object')return Object.fromEntries(Object.entries(obj).map(([k,v])=>[k,resolveTemplate(v,context)]));
 return pathValue(context,obj);
}
function atPath(value,locator){
 if(typeof locator!=='string'||!/^(data)(\.[a-zA-Z_][a-zA-Z0-9_]*|\.[0-9]+)+$/.test(locator))throw Error('Invalid resultPath in operation config');
 return locator.split('.').reduce((v,k)=>v?.[k],value);
}
function resultId(value){
 if(value===null||value===undefined||value==='')return null;
 if(Array.isArray(value)){
  if(value.length>1)throw Error('Multiple matching CRM records; resolve duplicates in HOMEWORKS before quoting');
  return resultId(value[0]);
 }
 if(typeof value==='object')return resultId(value.id);
 if(typeof value==='string'||typeof value==='number')return String(value);
 throw Error('Unexpected CRM record result; verify operation configuration');
}
function validateOperations(doc){
 if(!doc||doc.approvedAgainstSchema!==true)return {ready:false,reason:'HOMEWORKS operation mapping has not been verified against your account schema.'};
 for(const k of ['findCustomer','createCustomer','findProperty','createProperty','createEstimate']){
  const o=doc[k];
  if(!o||typeof o.document!=='string'||!/^(query|mutation)\s/.test(o.document.trim())||!o.document.trim().includes('{')||!o.variables||typeof o.variables!=='object'||typeof o.resultPath!=='string')return {ready:false,reason:`Missing or invalid ${k} operation.`};
 }
 if(doc.sendEstimate&&(!doc.sendEstimate.document||!doc.sendEstimate.resultPath))return {ready:false,reason:'Incomplete sendEstimate operation.'};
 return {ready:true,reason:''};
}
export function createHomeworksConnector({root,dataDir:configuredDataDir,publicBaseUrl,encryptionKey,fetchImpl=fetch}){
 const origin=checkPublicBase(publicBaseUrl);
 const key=parseEncryptionKey(encryptionKey);
 const callback=origin+'/oauth/callback';
 const dataDir=configuredDataDir?path.resolve(configuredDataDir):path.join(root,'data');
 const clientFile=path.join(dataDir,'homeworks-client.json');
 const tokenFile=path.join(dataDir,'homeworks-tokens.enc');
 const opsFile=path.join(root,'config','homeworks-operations.json');
 const requestsDir=path.join(dataDir,'requests');
 const pending=new Map();
 let refreshPromise=null;
 async function readClient(){
  if(process.env.HOMEWORKS_CLIENT_ID)return {client_id:process.env.HOMEWORKS_CLIENT_ID};
  try{return JSON.parse(await fs.readFile(clientFile,'utf8'));}catch(err){if(err.code==='ENOENT')return null;throw err;}
 }
 async function writePrivate(file,txt){
  await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});
  await fs.writeFile(file+'.tmp',txt,{mode:0o600});
  await fs.chmod(file+'.tmp',0o600);
  await fs.rename(file+'.tmp',file);
 }
 function encrypt(data){
  if(!key)throw Error('Set D2D_TOKEN_ENCRYPTION_KEY before OAuth connection');
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv),ciphertext=Buffer.concat([cipher.update(JSON.stringify(data),'utf8'),cipher.final()]);
  return JSON.stringify({v:1,iv:b64url(iv),tag:b64url(cipher.getAuthTag()),ciphertext:b64url(ciphertext)});
 }
 function decrypt(text){
  if(!key)throw Error('Set D2D_TOKEN_ENCRYPTION_KEY to access stored OAuth tokens');
  const blob=JSON.parse(text),cipher=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(blob.iv,'base64url'));
  cipher.setAuthTag(Buffer.from(blob.tag,'base64url'));
  return JSON.parse(Buffer.concat([cipher.update(Buffer.from(blob.ciphertext,'base64url')),cipher.final()]).toString('utf8'));
 }
 async function readTokens(){try{return decrypt(await fs.readFile(tokenFile,'utf8'));}catch(err){if(err.code==='ENOENT')return null;throw err;}}
 async function storeTokens(tokens){await writePrivate(tokenFile,encrypt(tokens));}
 async function postForm(url,params){
  const response=await fetchImpl(url,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(params),redirect:'error',signal:AbortSignal.timeout(15000)});
  const result=await response.json().catch(()=>({}));
  if(!response.ok||!result.access_token)throw Error('HOMEWORKS OAuth token request failed ('+response.status+'). Reconnect from Settings.');
  return result;
 }
 async function register(){
  if(!key)throw Error('Set D2D_TOKEN_ENCRYPTION_KEY on the server before connecting');
  const existing=await readClient();if(existing?.client_id)return existing.client_id;
  const response=await fetchImpl(BASE+'/oauth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_name:'MN Lawn Pros D2D Quick Quote',redirect_uris:[callback],grant_types:['authorization_code','refresh_token'],response_types:['code']}),redirect:'error',signal:AbortSignal.timeout(15000)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.client_id)throw Error('HOMEWORKS app registration failed ('+response.status+'). Check your redirect URL and API plan.');
  await writePrivate(clientFile,JSON.stringify({client_id:data.client_id,redirect_uri:callback}));
  return data.client_id;
 }
 async function authorizeUrl(){
  const id=await register(),state=b64url(crypto.randomBytes(32)),verifier=b64url(crypto.randomBytes(32)),challenge=b64url(sha(verifier));
  const stamp=Date.now();for(const [k,v] of pending)if(stamp-v.created>10*60*1000)pending.delete(k);
  pending.set(state,{verifier,created:stamp});
  const url=new URL(BASE+'/oauth/authorize');for(const [k,v] of Object.entries({client_id:id,redirect_uri:callback,response_type:'code',code_challenge:challenge,code_challenge_method:'S256',scope:'openid company',state}))url.searchParams.set(k,v);
  return url.toString();
 }
 async function handleCallback(query){
  const state=query.get('state')||'',p=pending.get(state);pending.delete(state);
  if(!p||Date.now()-p.created>10*60*1000)throw Error('OAuth session expired or state mismatch. Start connection again.');
  const code=query.get('code');if(!code)throw Error('HOMEWORKS did not provide an authorization code');
  const client=await readClient();if(!client?.client_id)throw Error('OAuth client not registered');
  const data=await postForm(BASE+'/oauth/token',{client_id:client.client_id,grant_type:'authorization_code',code,redirect_uri:callback,code_verifier:p.verifier});
  if(!data.refresh_token)throw Error('HOMEWORKS OAuth did not return a refresh token');
  await storeTokens({...data,expires_at:Date.now()+Math.max(60,Number(data.expires_in||3600)-60)*1000});
 }
 async function refreshToken(previous){
  const client=await readClient();
  const response=await postForm(BASE+'/oauth/token',{client_id:client.client_id,grant_type:'refresh_token',refresh_token:previous.refresh_token});
  if(!response.refresh_token)throw Error('HOMEWORKS did not rotate the refresh token; reconnect the account');
  const next={...response,expires_at:Date.now()+Math.max(60,Number(response.expires_in||3600)-60)*1000};await storeTokens(next);return next;
 }
 async function token(force=false){
  const old=await readTokens();if(!old)throw Error('HOMEWORKS OAuth is not connected');
  if(!force&&old.expires_at>Date.now()+30000)return old.access_token;
  if(!refreshPromise)refreshPromise=refreshToken(old).finally(()=>{refreshPromise=null;});
  return (await refreshPromise).access_token;
 }
 async function graphql(document,variables){
  async function call(accessToken){
   const response=await fetchImpl(GRAPHQL,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json','Authorization':'Bearer '+accessToken},body:JSON.stringify({query:document,variables}),redirect:'error',signal:AbortSignal.timeout(18000)});
   const data=await response.json().catch(()=>({}));return {response,data};
  }
  let {response,data}=await call(await token());
  if(response.status===401){({response,data}=await call(await token(true)));}
  if(!response.ok)throw Error('HOMEWORKS GraphQL returned HTTP '+response.status+'; verify access and permissions');
  if(data.errors?.length)throw Error('HOMEWORKS GraphQL rejected operation: '+data.errors.map(e=>e.message).join('; ').slice(0,500));
  if(!data.data)throw Error('HOMEWORKS GraphQL returned no data');
  return data;
 }
 async function operations(){try{return JSON.parse(await fs.readFile(opsFile,'utf8'));}catch(err){if(err.code==='ENOENT')return null;throw err;}}
 async function state(){
  const client=await readClient(),o=await operations(),validation=validateOperations(o),stored=await readTokens();
  return {registered:!!client?.client_id,authorized:!!stored?.access_token,operationsReady:validation.ready,operationsReason:validation.reason,autoSendConfigured:validation.ready&&!!o.sendEstimate,snowTaxConfigured:validation.ready&&o.snowTaxMode==='confirmed-tax-inclusive',redirectUri:callback,canSubmit:!!stored?.access_token&&validation.ready};
 }
 async function test(){const res=await graphql('query D2DConnectionTest { __typename }',{});return {ok:!!res.data?.__typename,typename:res.data?.__typename||null};}
 async function disconnect(){await fs.unlink(tokenFile).catch(e=>{if(e.code!=='ENOENT')throw e;});return {disconnected:true};}
 async function runConfigured(op,context,doc){
  const def=doc[op];if(!def)throw Error(op+' not configured');
  const variables=resolveTemplate(def.variables,context),result=await graphql(def.document,variables);
  return atPath(result,def.resultPath);
 }
 async function readRecord(id){const file=path.join(requestsDir,sha(id).toString('hex')+'.json');try{return JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
 async function saveRecord(id,value){await writePrivate(path.join(requestsDir,sha(id).toString('hex')+'.json'),JSON.stringify(value));}
 async function execute(payload){
  if(!validId(payload.request_id))throw Error('Invalid request ID');
  const o=await operations(),validation=validateOperations(o);
  if(!validation.ready)throw Error('HOMEWORKS GraphQL operations are not configured: '+validation.reason);
  await token();
  if(payload.estimates.some(e=>e.service_id==='snow-seasonal')&&o.snowTaxMode!=='confirmed-tax-inclusive')throw Error('Snow tax-inclusive mapping has not been verified; quote not submitted');
  const old=await readRecord(payload.request_id);
  if(old){return {status:old.status==='sent'?'sent':old.status==='created'?'created':'partial',estimateIds:old.estimateIds||[],message:old.status==='created'||old.status==='sent'?'Previously processed. No duplicate sent.':'A previous attempt may have partly completed. Check HOMEWORKS before retrying.'};}
  let record={status:'started',step:'started',estimateIds:[],startedAt:new Date().toISOString()};
  await saveRecord(payload.request_id,record);
  try{
   const context={payload,customerId:null,propertyId:null,estimateId:null,estimate:null};
   context.customerId=resultId(await runConfigured('findCustomer',context,o));
   if(!context.customerId)context.customerId=resultId(await runConfigured('createCustomer',context,o));
   if(!context.customerId)throw Error('Customer operation did not return an ID');
   record.step='customer-verified';await saveRecord(payload.request_id,record);
   context.propertyId=resultId(await runConfigured('findProperty',context,o));
   if(!context.propertyId)context.propertyId=resultId(await runConfigured('createProperty',context,o));
   if(!context.propertyId)throw Error('Property operation did not return an ID');
   record.step='property-verified';await saveRecord(payload.request_id,record);
   const checks=[];
   for(const estimate of payload.estimates){
    context.estimate=estimate;
    context.estimateId=resultId(await runConfigured('createEstimate',context,o));
    if(!context.estimateId)throw Error('Estimate operation did not return an ID');
    record.estimateIds.push(context.estimateId);record.step='estimate-created';await saveRecord(payload.request_id,record);
    let sent=false;
    if(o.sendEstimate){const acknowledged=await runConfigured('sendEstimate',context,o);sent=acknowledged===true||acknowledged==='sent';}
    checks.push({created:true,sent});
   }
   record.status=checks.every(x=>x.sent)?'sent':'created';record.step='done';await saveRecord(payload.request_id,record);
   return {status:record.status,estimateIds:record.estimateIds,message:record.status==='sent'?'HOMEWORKS reported estimate delivery. Confirm receipt with the customer.':'HOMEWORKS estimate(s) created. Sending is not configured or verified; send from HOMEWORKS.'};
  }catch(err){record.status='review';record.step=record.step||'started';record.errorKind='manual-review';await saveRecord(payload.request_id,record);throw Error(err.message+' — This request is locked to prevent duplicate estimates. Check HOMEWORKS before trying again.');}
 }
 return {register,authorizeUrl,handleCallback,state,test,disconnect,execute,graphql};
}
