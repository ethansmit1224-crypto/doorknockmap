/* MN Lawn Pros DoorKnockMap + HOMEWORKS private API.
   Protected by Supabase account authentication and an explicit operator allow-list.
   No tokens or HOMEWORKS GraphQL operations are exposed to GitHub Pages. */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createHomeworksConnector} from './homeworks-api.mjs';

const ROOT=path.dirname(fileURLToPath(import.meta.url));
const HOST=process.env.D2D_HOST||'127.0.0.1';
const PORT=Number(process.env.D2D_PORT||process.env.PORT||8787);
const USER=process.env.D2D_APP_USER||'';
const PASSWORD=process.env.D2D_APP_PASSWORD||'';
const ADMIN_PIN=process.env.D2D_ADMIN_PIN||'';
const WEBHOOK_URL=process.env.D2D_WEBHOOK_URL||'';
const WEBHOOK_TOKEN=process.env.D2D_WEBHOOK_TOKEN||'';
const DATA_DIR=path.resolve(process.env.D2D_DATA_DIR||path.join(ROOT,'data'));
const CATALOG_FILE=path.join(DATA_DIR,'catalog.json');
const SUPA_URL=(process.env.D2D_SUPABASE_URL||'').replace(/\/$/,'');
const SUPA_KEY=process.env.D2D_SUPABASE_PUBLISHABLE_KEY||'';
const OWNER=process.env.D2D_OWNER_USER_ID||'';
const ALLOWED=new Set([OWNER,...(process.env.D2D_ALLOWED_USER_IDS||'').split(',')].map(x=>x.trim()).filter(Boolean));
const CORS_ORIGINS=new Set((process.env.D2D_ALLOWED_ORIGINS||'https://ethansmit1224-crypto.github.io,http://localhost:8787,http://127.0.0.1:8787').split(',').map(x=>x.trim()).filter(Boolean));
const PUBLIC_BASE=process.env.D2D_PUBLIC_BASE_URL||process.env.RENDER_EXTERNAL_URL||`http://localhost:${PORT}`;
const homeworks=createHomeworksConnector({root:ROOT,dataDir:DATA_DIR,publicBaseUrl:PUBLIC_BASE,encryptionKey:process.env.D2D_TOKEN_ENCRYPTION_KEY||''});

async function accountFor(req){
 const h=req.headers.authorization||'';
 if(typeof h!=='string'||!/^Bearer [^\s]+$/.test(h))return {error:'Sign in to DoorKnockMap Account before quoting.',status:401};
 const token=h.slice(7);
 try{
  const response=await fetch(SUPA_URL+'/auth/v1/user',{method:'GET',headers:{'apikey':SUPA_KEY,'Authorization':`Bearer ${token}`,'Accept':'application/json'},redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!response.ok)return {error:'DoorKnockMap login expired. Sign in again under Account.',status:401};
  const user=await response.json();
  if(!user?.id||!ALLOWED.has(user.id))return {error:'This login is not authorized to create estimates.',status:403};
  return {userId:user.id,owner:user.id===OWNER};
 }catch(e){return {error:'Could not verify DoorKnockMap login. Check the connection.',status:503};}
}
function applyCors(req,res){
 const origin=req.headers.origin;
 if(!origin)return true;
 if(!CORS_ORIGINS.has(origin))return false;
 res.setHeader('Access-Control-Allow-Origin',origin);
 res.setHeader('Vary','Origin');
 res.setHeader('Access-Control-Allow-Methods','GET,POST,PUT,OPTIONS');
 res.setHeader('Access-Control-Allow-Headers','Authorization,Content-Type,X-Admin-Pin');
 res.setHeader('Access-Control-Max-Age','600');
 return true;
}
function callbackPage(ok,message){
 const safe=String(message).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HOMEWORKS connection</title><body style="font:16px system-ui;max-width:550px;margin:40px auto;padding:18px"><h1>${ok?'HOMEWORKS connected':'HOMEWORKS connection failed'}</h1><p>${safe}</p><p>You can close this tab and refresh Quick Quote Settings.</p></body></html>`;
}


const DEFAULT_CATALOG={
 leaf:{serviceId:'leaf-cleanup',name:'Final leaf cleanup',description:'Blow out beds and rock beds, clear the entire property, vacuum/collect all leaves, and haul away all debris.',options:[
  {id:'leaf-1',label:'Quick quote 1',amount:220},{id:'leaf-2',label:'Quick quote 2',amount:320},{id:'leaf-3',label:'Quick quote 3',amount:440}
 ]},
 snow:{serviceId:'snow-seasonal',name:'Full-season residential snow removal',description:'Unlimited 1-inch-and-above snow events Nov 1 through Apr 1. Driveway, sidewalks, main walkways, steps, and city-plow ridge; snowblowers and shovels only. Overnight snow cleared by 6 AM. Route activation requires owner approval.',pricesTaxIncluded:true,options:[
  {id:'snow-2',label:'2-car',amount:705},{id:'snow-3',label:'3-car',amount:815},{id:'snow-4plus',label:'4+-car',amount:975}
 ]},
 rules:{leafStandaloneMin:220,leafAnchorMin:110,manHourRate:110}
};
let catalog=structuredClone(DEFAULT_CATALOG);
const recent=new Map(),active=new Set();
const json=(res,status,obj)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj));};
const strip=(x,max=160)=>typeof x==='string'?x.trim().slice(0,max):'';
const cents=x=>Math.round(x*100)/100;
function safeEq(x,y){if(typeof x!=='string'||typeof y!=='string')return false;const a=Buffer.from(x),b=Buffer.from(y);return a.length===b.length&&crypto.timingSafeEqual(a,b);}
function authorized(req){if(!PASSWORD)return true;const h=req.headers.authorization||'';if(!h.startsWith('Basic '))return false;try{const decoded=Buffer.from(h.slice(6),'base64').toString('utf8');const sep=decoded.indexOf(':');return sep>0&&safeEq(decoded.slice(0,sep),USER)&&safeEq(decoded.slice(sep+1),PASSWORD);}catch{return false;}}
async function readJSON(req){const chunks=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>22000)throw Error('Request too large');chunks.push(chunk);}try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('Invalid JSON');}}
function validateCatalog(obj){if(!obj||typeof obj!=='object')return false;for(const kind of ['leaf','snow']){const prices=obj[kind]?.options;const ids=DEFAULT_CATALOG[kind].options.map(x=>x.id);if(!Array.isArray(prices)||prices.length!==3||!prices.every((x,i)=>x?.id===ids[i]&&typeof x.label==='string'&&x.label.trim().length>0&&x.label.trim().length<=45&&typeof x.amount==='number'&&Number.isFinite(x.amount)&&x.amount>0&&x.amount<=100000&&Math.abs(x.amount*100-Math.round(x.amount*100))<1e-6))return false;}return obj.leaf.options.every(x=>x.amount>=DEFAULT_CATALOG.rules.leafStandaloneMin)&&obj.snow.options.every((x,i)=>x.label===DEFAULT_CATALOG.snow.options[i].label);}
function normalizedCatalog(obj){const result=structuredClone(DEFAULT_CATALOG);for(const kind of ['leaf','snow'])result[kind].options=obj[kind].options.map(o=>({id:o.id,label:o.label.trim(),amount:cents(o.amount)}));return result;}
async function loadCatalog(){try{const raw=JSON.parse(await fs.readFile(CATALOG_FILE,'utf8'));if(validateCatalog(raw))catalog=normalizedCatalog(raw);else console.warn('Invalid catalog saved on disk; defaults used');}catch(e){if(e.code!=='ENOENT')console.warn('Unable to read catalog:',e.message);}}
function assert(condition,description){if(!condition)throw Error(description);}
function makePayload(input){
 assert(input&&typeof input==='object','Missing quote request');
 const customer=input.customer||{},property=input.property||{},delivery=input.delivery||{},sales=input.sales||{};
 const first=strip(customer.firstName,80),last=strip(customer.lastName,80),phone=strip(customer.phone,30),email=strip(customer.email,150).toLowerCase(),address=strip(property.address,160),city=strip(property.city,80),zip=strip(property.zip,10),rep=strip(sales.rep,80)||'Unassigned';
 assert(first&&address.length>=5&&city,'First name, property street address, and city are required');
 assert(phone||email,'Mobile or email is required');
 assert(!phone||[10,11].includes(phone.replace(/\D/g,'').length),'Invalid phone number');
 assert(!email||/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),'Invalid email');
 assert(['sms','email'].includes(delivery.channel),'Invalid delivery method');
 assert(delivery.channel==='sms'?!!phone:!!email,'Selected delivery channel requires customer contact');
 assert(delivery.consent===true,'Homeowner must consent to receive this specific estimate');
 const id=strip(input.requestId,90);assert(/^[a-zA-Z0-9.-]{10,90}$/.test(id),'Invalid request ID');
 const rawQuotes=input.quotes;assert(Array.isArray(rawQuotes)&&rawQuotes.length>=1&&rawQuotes.length<=2,'Choose one service or leaf plus snow');
 assert(rawQuotes.every(x=>x&&typeof x==='object'),'Quote details are invalid');
 const types=rawQuotes.map(x=>x.serviceId);
 assert(new Set(types).size===types.length,'Duplicate service in quote');
 assert(types.every(x=>['leaf-cleanup','snow-seasonal'].includes(x)),'Unknown service');
 assert(rawQuotes.length===1||types[0]==='leaf-cleanup'&&types[1]==='snow-seasonal','Bundle must be leaf followed by snow');
 const built=[];
 for(const q of rawQuotes){
  assert(['quoted','sold'].includes(q.status),'Invalid quote outcome');
  if(q.serviceId==='leaf-cleanup'){
   const same=q.jobType==='anchor';assert(['anchor','standalone'].includes(q.jobType),'Invalid leaf job category');
   const hours=q.estimatedManHours===null||q.estimatedManHours===undefined||q.estimatedManHours===''?null:Number(q.estimatedManHours);
   assert(hours===null||Number.isFinite(hours)&&hours>=0&&hours<=99,'Estimated man-hours must be 0 to 99');
   const anchorId=strip(q.anchorJobId,70),date=strip(q.requestedDate,10),timeWindow=strip(q.timeWindow,15);
   assert(['morning','afternoon','flexible'].includes(timeWindow),'Invalid service time window');
   assert(!date||/^\d{4}-\d{2}-\d{2}$/.test(date),'Invalid service date');
   if(same){assert(anchorId.length>0,'Anchor job number required');assert(q.anchorVerified===true,'Same-street, same-date eligibility must be confirmed');assert(date,'Anchor service date required');}
   let amount,priceLabel,priceId;
   if(q.optionId==='custom'){
    amount=Number(q.customPrice);assert(Number.isFinite(amount)&&amount>0&&amount<=100000&&Math.abs(amount*100-Math.round(amount*100))<1e-6,'Invalid custom leaf quote');priceId='custom';priceLabel='Exact property quote';
   }else{
    const opt=catalog.leaf.options.find(x=>x.id===q.optionId);assert(opt,'Unknown leaf price button');amount=opt.amount;priceLabel=opt.label;priceId=opt.id;
   }
   const min=same?catalog.rules.leafAnchorMin:catalog.rules.leafStandaloneMin;
   assert(Math.round(amount*100)>=Math.round(Math.max(min,(hours||0)*catalog.rules.manHourRate)*100),'Leaf price below your required minimum or man-hour rate; discounts are not permitted');
   const detail={service_id:'leaf-cleanup',service_name:catalog.leaf.name,description:catalog.leaf.description,price_option:priceId,price_option_label:priceLabel,line_items:[{name:catalog.leaf.name,description:catalog.leaf.description,quantity:1,unit_price:cents(amount)}],amount:cents(amount),currency:'USD',tax_included:false,price_status:'quoted_amount_before_any_applicable_tax',outcome:q.status,requested_service_date:date,time_preference:timeWindow,leaf_pricing:{kind:same?'same-street-anchor':'standalone',anchor_job_number:same?anchorId:'',verified_same_street_same_date:same,estimated_man_hours:hours,minimum_applied:min,rate_reference_per_man_hour:catalog.rules.manHourRate}};
   built.push(detail);
  }else{
   const opt=catalog.snow.options.find(x=>x.id===q.optionId);assert(opt,'Unknown snow package');
   const payment=strip(q.paymentPlan,20),agreement=strip(q.agreementStatus,20),card=strip(q.cardStatus,20),route=strip(q.routeStatus,20);
   assert(['undecided','full','four-installments'].includes(payment),'Invalid payment preference');
   assert(['not-sent','sent','signed'].includes(agreement),'Invalid agreement status');
   assert(['not-on-file','on-file'].includes(card),'Invalid card status');
   assert(['pending','waitlist'].includes(route),'A rep cannot activate a snow route');
   const crossed=q.crossSellFromLeaf===true;
   if(crossed){assert(types.includes('leaf-cleanup')&&built.find(e=>e.service_id==='leaf-cleanup'&&e.outcome==='sold'),'Snow cross-sell is only allowed after a booked leaf job');}
   if(types.length===2)assert(crossed,'Bundled snow quote must be marked as a leaf cross-sell');
   built.push({service_id:'snow-seasonal',service_name:catalog.snow.name,description:catalog.snow.description,price_option:opt.id,price_option_label:opt.label,driveway_car_capacity:opt.id==='snow-2'?'2 cars':opt.id==='snow-3'?'3 cars':'4+ cars',line_items:[{name:`Full-season snow removal - ${opt.label}`,description:catalog.snow.description,quantity:1,unit_price:opt.amount}],amount:opt.amount,currency:'USD',tax_included:true,price_status:'total_tax_included_no_additional_tax',outcome:q.status,payment_preference:payment,payment_installments:payment==='four-installments'?4:null,agreement_status:agreement,card_on_file:card==='on-file',route_status:route==='pending'?'pending-owner-confirmation':'waitlist',cross_sold_after_leaf:crossed,service_terms:{season:'Nov 1 - Apr 1',trigger_inches:1,unlimited_events:true,includes:['driveway','sidewalks','main walkways','steps','city plow ridge'],equipment:['snowblower','shovel'],overnight_completion:'by 6 AM',route_approval_required:true}});
  }
 }
 return {request_id:id,source:'Door-to-door',customer:{first_name:first,last_name:last,mobile_phone:phone,email},property:{street_address:address,city,state:'MN',postal_code:zip},estimates:built,...(built.length===1?{estimate:built[0]}:{}),quoted_total_before_any_leaf_tax:cents(built.reduce((n,x)=>n+x.amount,0)),delivery:{requested:true,preferred_channel:delivery.channel,consent_confirmed:true},sales:{rep,neighborhood:strip(sales.neighborhood,100),notes:strip(sales.notes,1600)},workflow:{find_or_create_customer:true,create_estimates:built.length,send_estimates_when_supported:true,do_not_activate_snow_without_owner_approval:true}};
}
async function forward(payload){const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),20000);try{const headers={'Content-Type':'application/json','X-D2D-Request-ID':payload.request_id};if(WEBHOOK_TOKEN)headers.Authorization=`Bearer ${WEBHOOK_TOKEN}`;const response=await fetch(WEBHOOK_URL,{method:'POST',body:JSON.stringify(payload),headers,signal:ctl.signal,redirect:'error'});const responseText=await response.text();let data={};try{data=JSON.parse(responseText);}catch{}if(!response.ok)throw Error(`Automation returned HTTP ${response.status}. Verify HOMEWORKS before retrying.`);
 // Only trust record-creation / sending flags if accompanied by IDs. For multiple estimates,
 // demand one explicit status object per estimate to avoid falsely calling everything sent.
 const count=payload.estimates.length;let confirmed=[];
 if(Array.isArray(data.estimates)&&data.estimates.length===count){confirmed=data.estimates.map(x=>({created:x?.estimate_created===true&&typeof x?.estimate_id==='string'&&!!x.estimate_id,sent:x?.estimate_sent===true&&typeof x?.estimate_id==='string'&&!!x.estimate_id,id:typeof x?.estimate_id==='string'?x.estimate_id:''}));}
 else if(count===1){confirmed=[{created:data.estimate_created===true&&typeof data.estimate_id==='string'&&!!data.estimate_id,sent:data.estimate_sent===true&&typeof data.estimate_id==='string'&&!!data.estimate_id,id:typeof data.estimate_id==='string'?data.estimate_id:''}];}
 const estimateIds=confirmed.filter(x=>x.id).map(x=>x.id),allSent=confirmed.length===count&&confirmed.every(x=>x.sent),allCreated=confirmed.length===count&&confirmed.every(x=>x.created||x.sent),someCreated=confirmed.some(x=>x.created||x.sent);
 if(allSent)return {status:'sent',estimateIds,message:`Automation explicitly confirmed all ${count} estimate${count===1?'':'s'} sent. Verify in HOMEWORKS.`};
 if(allCreated)return {status:'created',estimateIds,message:`All ${count} estimate${count===1?'s were':' was'} created; delivery has not been confirmed.`};
 if(someCreated)return {status:'partial',estimateIds,message:'Some estimates were confirmed; verify each service in HOMEWORKS before retrying.'};
 return {status:'queued',estimateIds:[],message:'Automation received the request. Customer, estimate creation, and delivery are not yet verified in HOMEWORKS.'};
 }catch(err){if(err.name==='AbortError')throw Error('Automation timed out and may have partially succeeded. Check HOMEWORKS before resubmitting.');throw err;}finally{clearTimeout(timer);}}
async function handler(req,res){
 res.setHeader('X-Frame-Options','DENY');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');
 const url=new URL(req.url||'/',`http://${req.headers.host||'localhost'}`);
 if(!applyCors(req,res)){json(res,403,{error:'Origin not allowed'});return;}
 if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
 if(req.method==='GET'&&url.pathname==='/health'){json(res,200,{ok:true});return;}
 if(req.method==='GET'&&url.pathname==='/oauth/callback'){
  try{await homeworks.handleCallback(url.searchParams);res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(callbackPage(true,'Your CRM OAuth tokens were saved securely on the private server.'));}
  catch(e){res.writeHead(400,{'Content-Type':'text/html; charset=utf-8'});res.end(callbackPage(false,e.message));}
  return;
 }
 const user=await accountFor(req);
 if(user.error){json(res,user.status,{error:user.error});return;}
 if(req.method==='GET'&&url.pathname==='/api/status'){
  const hw=await homeworks.state();
  json(res,200,{mode:hw.canSubmit?'homeworks':WEBHOOK_URL?'webhook':'setup',catalog,homeworks:{authorized:hw.authorized,operationsReady:hw.operationsReady,autoSendConfigured:hw.autoSendConfigured,reason:hw.operationsReason},isOwner:user.owner});return;
 }
 if(url.pathname.startsWith('/api/homeworks/')){
  if(!user.owner){json(res,403,{error:'Only the account owner may manage CRM access.'});return;}
  try{
   if(req.method==='GET'&&url.pathname==='/api/homeworks/status'){json(res,200,await homeworks.state());return;}
   if(req.method==='POST'&&url.pathname==='/api/homeworks/connect'){json(res,200,{url:await homeworks.authorizeUrl()});return;}
   if(req.method==='POST'&&url.pathname==='/api/homeworks/test'){json(res,200,await homeworks.test());return;}
   if(req.method==='POST'&&url.pathname==='/api/homeworks/disconnect'){json(res,200,await homeworks.disconnect());return;}
  }catch(e){json(res,400,{error:e.message});return;}
 }
 if(req.method==='PUT'&&url.pathname==='/api/catalog'){
  if(!user.owner){json(res,403,{error:'Only the owner can change pricing.'});return;}
  if(!ADMIN_PIN){json(res,403,{error:'Set D2D_ADMIN_PIN on the server before editing prices.'});return;}
  if(!safeEq(req.headers['x-admin-pin'],ADMIN_PIN)){json(res,403,{error:'Incorrect owner PIN.'});return;}
  try{const incoming=await readJSON(req);if(!validateCatalog(incoming)){json(res,400,{error:'Exactly three valid prices per service are required; leaf preset minimum is $220.'});return;}
   catalog=normalizedCatalog(incoming);await fs.mkdir(path.dirname(CATALOG_FILE),{recursive:true,mode:0o700});await fs.writeFile(CATALOG_FILE,JSON.stringify(catalog,null,2),{mode:0o600});json(res,200,{catalog});}
  catch(err){json(res,400,{error:err.message});}return;
 }
 if(req.method==='POST'&&url.pathname==='/api/quotes'){
  try{
   const body=await readJSON(req),payload=makePayload(body),key=payload.request_id;
   if(active.has(key)){json(res,409,{error:'This request is still processing. Do not resubmit.'});return;}
   if(recent.has(key)){json(res,200,recent.get(key));return;}
   const hw=await homeworks.state();
   if(!hw.canSubmit&&!WEBHOOK_URL){json(res,503,{error:hw.authorized?'Your HOMEWORKS account is connected, but verified GraphQL customer and estimate operations must be configured before real quotes can be created.':'HOMEWORKS has not been connected yet. Use Quick Quote Settings to connect the owner account.'});return;}
   active.add(key);
   try{const output=hw.canSubmit?await homeworks.execute(payload):await forward(payload);recent.set(key,output);if(recent.size>300)recent.delete(recent.keys().next().value);json(res,200,output);}
   catch(err){json(res,502,{error:err.message});}
   finally{active.delete(key);}
  }catch(err){json(res,400,{error:err.message});}return;
 }
 json(res,404,{error:'Not found'});
}
if(!Number.isInteger(PORT)||PORT<1||PORT>65535)throw Error('Invalid port');
if(!SUPA_URL.startsWith('https://')||!SUPA_KEY||!OWNER)throw Error('Set D2D_SUPABASE_URL, D2D_SUPABASE_PUBLISHABLE_KEY, and D2D_OWNER_USER_ID before starting the protected backend.');
if(!ADMIN_PIN)throw Error('Set a unique D2D_ADMIN_PIN in server environment.');
if(!CORS_ORIGINS.size)throw Error('Set D2D_ALLOWED_ORIGINS to your GitHub Pages origin.');
if(!/^https?:\/\//.test(PUBLIC_BASE))throw Error('D2D_PUBLIC_BASE_URL must be a valid origin.');
if(!['127.0.0.1','localhost','::1'].includes(HOST)&&!PUBLIC_BASE.startsWith('https://'))throw Error('Public binding requires a real HTTPS D2D_PUBLIC_BASE_URL.');
if(WEBHOOK_URL){const url=new URL(WEBHOOK_URL);if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['127.0.0.1','localhost'].includes(url.hostname)))throw Error('Webhook must use HTTPS except for localhost testing.');}
await loadCatalog();
const server=http.createServer((req,res)=>{handler(req,res).catch(err=>{console.error(err);if(!res.headersSent)json(res,500,{error:'Unexpected server error'});else res.end();});});
server.listen(PORT,HOST,()=>console.log(`MN Lawn Pros secured quote API listening at http://${HOST}:${PORT}; publicly connect only through HTTPS.`));
