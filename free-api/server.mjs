// Zero-disk, free-tier-safe Node API for DoorKnockMap. Credentials live ONLY in Render.
import http from "node:http";
import { timingSafeEqual, createHash } from "node:crypto";
import { DEFAULT_CATALOG, validateCatalog, validateQuote } from "./catalog.mjs";
import { ONE_TIME_TEST_REQUEST_ID, validateOneTimeTestQuote } from "./one-time-test.mjs";
import { sdkFactory, discover, createCustomer, createEstimate, makeCustomerInputs, makeEstimateInputs, assertEstimateSchema } from "./zapier.mjs";
const env=process.env;
const port=Number(env.PORT||3000);
const json=(res,status,data,origin="")=>{res.writeHead(status,{
  "Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",
  ...(origin?{"Access-Control-Allow-Origin":origin,"Vary":"Origin"}:{})});res.end(JSON.stringify(data));};
const allowed=(env.D2D_ALLOWED_ORIGINS||"https://ethansmit1224-crypto.github.io").split(",").map(x=>x.trim()).filter(Boolean);
const originFor=req=>{const o=req.headers.origin||"";return allowed.includes(o)?o:"";};
const secureStringEq=(a,b)=>{
  const ah=createHash("sha256").update(String(a)).digest(),bh=createHash("sha256").update(String(b)).digest();
  return timingSafeEqual(ah,bh)&&Boolean(a)&&Boolean(b);
};
// Do not log or return actual secrets. Render's *private* Logs page can
// list missing key NAMES to help the owner safely finish configuration.
function missingRequiredEnvironmentKeys(){
  const required=["D2D_OWNER_USER_ID","D2D_ADMIN_PIN","D2D_SUPABASE_URL",
    "D2D_SUPABASE_PUBLISHABLE_KEY","ZAPIER_CLIENT_ID","ZAPIER_CLIENT_SECRET"];
  const missing=required.filter(key=>!String(env[key]??"").trim());
  if(!String(env.D2D_SUPABASE_SECRET_KEY || env.D2D_SUPABASE_SERVICE_ROLE_KEY || "").trim())
    missing.push("D2D_SUPABASE_SERVICE_ROLE_KEY (or D2D_SUPABASE_SECRET_KEY)");
  return missing;
}
function isConfigured(){return missingRequiredEnvironmentKeys().length===0;}
// Extra safety lock: even if someone accidentally leaves ZAPIER_LIVE_WRITES=true,
// customer and estimate creation stays disabled until the owner deliberately
// sets a second Environment setting in Render. This approval value is a safety
// confirmation, not a password or a substitute for Supabase authentication.
// Confirmed issue (Nov 29, 2026): Zapier HOMEWORKS Create Estimate writes
// a real draft but throws an output parsing error. The original system could
// create one more draft each time a user retried. Fail closed until the
// integration response is fixed and a real end-to-end draft is verified.
const HOMEWORKS_ESTIMATE_CREATION_PAUSED = true;
function ownerArmedSingleTest(){
  return env.ZAPIER_LIVE_WRITES==="true" && env.D2D_MANUAL_WRITE_APPROVAL==="approved";
}
function crmWritesEnabled(){
  return !HOMEWORKS_ESTIMATE_CREATION_PAUSED && ownerArmedSingleTest();
}
function fetchSafe(url,options,timeout=12000){
  return fetch(url,{...options,signal:AbortSignal.timeout(timeout)});
}
async function readBody(req){
  let raw="";for await(const chunk of req){raw+=chunk;if(raw.length>25000)throw Object.assign(new Error("Payload too large."),{status:413});}
  try{return JSON.parse(raw);}catch{throw Object.assign(new Error("Invalid JSON."),{status:400});}
}
function supabaseRest(table,query=""){
  const base=env.D2D_SUPABASE_URL;
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(base))throw Error("Supabase URL not configured.");
  if(!["d2d_quote_state","d2d_quote_catalog","d2d_customer_index"].includes(table))throw Error("Invalid table.");
  return base+"/rest/v1/"+table+(query?"?"+query:"");
}
async function db(table,{method="GET",query="",data,prefer}={}){
  const secretKey=env.D2D_SUPABASE_SECRET_KEY || env.D2D_SUPABASE_SERVICE_ROLE_KEY;
  const isNewSecret=secretKey.startsWith("sb_secret_");
  // New Supabase secret keys are API keys, not JWTs. Only legacy service_role
  // JWT keys belong in Authorization: Bearer.
  const result=await fetchSafe(supabaseRest(table,query),{
    method,
    headers:{"apikey":secretKey,
      ...(!isNewSecret?{"Authorization":"Bearer "+secretKey}:{}),
      "Content-Type":"application/json",...(prefer?{"Prefer":prefer}:{})},
    ...(data!==undefined?{body:JSON.stringify(data)}:{})
  });
  if(!result.ok)throw Error("Supabase database error "+result.status+". Run the SQL setup and verify private keys.");
  if(result.status===204)return [];
  return await result.json().catch(()=>[]);
}
async function readCatalog(){
  const rows=await db("d2d_quote_catalog",{query:"id=eq.main&select=catalog&limit=1"});
  return rows?.[0]?.catalog || DEFAULT_CATALOG;
}
async function saveCatalog(catalog){
  await db("d2d_quote_catalog",{method:"POST",query:"on_conflict=id",data:{id:"main",catalog},prefer:"resolution=merge-duplicates,return=minimal"});
}
async function getQuote(requestId){
  const rows=await db("d2d_quote_state",{query:"request_id=eq."+encodeURIComponent(requestId)+"&select=*&limit=1"});
  return rows?.[0]||null;
}
async function updateQuote(requestId,changes){
  await db("d2d_quote_state",{method:"PATCH",query:"request_id=eq."+encodeURIComponent(requestId),
    data:{...changes,updated_at:new Date().toISOString()},prefer:"return=minimal"});
}
const stable = value => JSON.stringify(value, (_,v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))) : v);
async function claimQuote(q,userId){
  const inserted=await db("d2d_quote_state",{method:"POST",query:"on_conflict=request_id",
    data:{request_id:q.requestId,user_id:userId,request_payload:q,status:"processing",estimate_ids:[]},
    prefer:"resolution=ignore-duplicates,return=representation"});
  if(inserted.length)return {isNew:true,record:inserted[0]};
  const existing=await getQuote(q.requestId);
  if(!existing)throw Error("Quote state unavailable after duplicate submission.");
  if(existing.user_id!==userId || stable(existing.request_payload)!==stable(q))throw Object.assign(new Error("Request ID already exists with different details."),{status:409});
  return {isNew:false,record:existing};
}
function publicQuote(row){
  return {requestId:row.request_id,status:row.status,
    customerId:row.customer_id||null,estimateIds:row.estimate_ids||[],
    message:row.message||"Please review and send the estimates in HOMEWORKS."};
}
function contactKeys(q){
  const cleanPhone=(q.customer.phone||"").replace(/\D/g,"");
  return [...new Set([
    q.customer.email?"email:"+q.customer.email.toLowerCase():"",
    cleanPhone?"phone:"+cleanPhone:"",
  ].filter(Boolean).map(x=>createHash("sha256").update(x).digest("hex")))];
}
async function existingCustomer(q){
  const keys=contactKeys(q);
  for(const key of keys){
    const rows=await db("d2d_customer_index",{query:"contact_key=eq."+key+"&select=customer_id&limit=1"});
    if(rows?.[0]?.customer_id)return rows[0].customer_id;
  }
  return null;
}
async function rememberCustomer(q,customerId){
  const keys=contactKeys(q);
  if(keys.length)await db("d2d_customer_index",{method:"POST",query:"on_conflict=contact_key",
    data:keys.map(contact_key=>({contact_key,customer_id:customerId})),
    prefer:"resolution=merge-duplicates,return=minimal"});
}
async function authorize(req){
  const bearer=String(req.headers.authorization||"");
  if(!/^Bearer [^\s]+$/.test(bearer))throw Object.assign(new Error("Sign in under DoorKnockMap > Account first."),{status:401});
  if(!env.D2D_SUPABASE_URL || !env.D2D_SUPABASE_PUBLISHABLE_KEY)throw Error("Supabase auth is not configured.");
  const r=await fetchSafe(env.D2D_SUPABASE_URL+"/auth/v1/user",{
    headers:{"apikey":env.D2D_SUPABASE_PUBLISHABLE_KEY,"Authorization":bearer}
  });
  if(!r.ok)throw Object.assign(new Error("DoorKnockMap sign-in expired; sign in again."),{status:401});
  const user=await r.json();
  const permitted=[env.D2D_OWNER_USER_ID,...(env.D2D_ALLOWED_USER_IDS||"").split(",")].map(x=>x.trim()).filter(Boolean);
  if(!permitted.includes(user?.id))throw Object.assign(new Error("This DoorKnockMap account is not approved for CRM quoting."),{status:403});
  return user.id;
}
async function runLiveQuote(q,userId){
  // Ensure the SDK connection and action-field schemas work BEFORE writing quote state.
  const sdk=sdkFactory(),connection=await discover(sdk);
  // Fail closed before creating a customer if an estimate's item/rate inputs
  // cannot be prepared in the schema-required line-item array.
  assertEstimateSchema(connection.estimateSchema,connection.estimateFields);
  makeCustomerInputs(connection.customerFields,q);
  for(const item of q.items)makeEstimateInputs(connection.estimateFields,q,item,"PREFLIGHT_ONLY");
  const {isNew,record}=await claimQuote(q,userId);
  if(!isNew)return {status:record.status==="created"?200:409,body:publicQuote(record)};
  let customerId=null,ids=[],stage="find-existing-customer";
  try{
    customerId=await existingCustomer(q);
    if(!customerId){stage="create-customer";customerId=await createCustomer(sdk,connection,q);}
    stage="save-customer-id";
    await updateQuote(q.requestId,{customer_id:customerId});
    stage="index-customer";
    await rememberCustomer(q,customerId);
    for(let i=0;i<q.items.length;i++){
      stage="create-estimate-"+(i+1);
      const id=await createEstimate(sdk,connection,q,q.items[i],customerId,i);
      ids.push(id);
      stage="save-estimate-id-"+(i+1);
      await updateQuote(q.requestId,{estimate_ids:ids});
    }
    stage="mark-created";
    const message="Zapier reported "+ids.length+" draft estimate"+(ids.length===1?"":"s")+" created. Nothing sent. Open HOMEWORKS and verify EACH line item, quantity and rate before sending; the integration cannot yet independently verify the saved estimate contents.";
    await updateQuote(q.requestId,{status:"created",estimate_ids:ids,message});
    return {status:200,body:{status:"created",customerId,estimateIds:ids,message}};
  }catch(err){
    // A timeout or partial response is NOT safe to retry blindly. The action
    // may have succeeded on Zapier/Homeworks even if this server saw an error.
    const status=ids.length?"partial":"review_required";
    // Stage names identify the failed operation without disclosing customer
    // payloads, CRM credentials, or full Zapier request/response bodies.
    const rawMessage=String(err?.message||"Unknown integration error");
    const secretValues=[env.ZAPIER_CLIENT_ID,env.ZAPIER_CLIENT_SECRET,
      env.D2D_SUPABASE_SECRET_KEY,env.D2D_SUPABASE_SERVICE_ROLE_KEY,
      env.D2D_ADMIN_PIN].filter(x=>typeof x==="string"&&x.length>7);
    const safeDetail=secretValues.reduce((msg,v)=>msg.split(v).join("[REDACTED]"),rawMessage).slice(0,260);
    const message="Needs HOMEWORKS review at "+stage+": "+safeDetail+
      ". Do not resubmit until you check for existing HOMEWORKS records.";
    await updateQuote(q.requestId,{status,message,estimate_ids:ids,customer_id:customerId}).catch(()=>{});
    return {status:409,body:{status,customerId,estimateIds:ids,message}};
  }
}
async function runOneTimeTest(q,userId){
  // No customer-creation action is ever called here.
  // Reuse a CRM customer that our backend already recorded and indexed.
  const customerId=await existingCustomer(q);
  if(!customerId)throw Object.assign(
    new Error("Existing test customer not found in the DoorKnockMap CRM index. Enter the SAME phone/email used for earlier tests. No customer or estimate was created."),
    {status:409}
  );
  const sdk=sdkFactory(),meta=await discover(sdk);
  assertEstimateSchema(meta.estimateSchema,meta.estimateFields);
  makeEstimateInputs(meta.estimateFields,q,q.items[0],customerId);
  // This UUID is global, fixed in source, and *never* changed by the browser.
  // Supabase's request_id PK ensures the estimate action can be attempted at
  // most once, even under concurrent clicks/refreshes or uncertain responses.
  const {isNew,record}=await claimQuote(q,userId);
  if(!isNew)return {status:409,body:{
    ...publicQuote(record),
    message:"The ONE-TIME HOMEWORKS estimate test was already attempted. Do not retry. Review the existing test customer's estimates in HOMEWORKS."
  }};
  await updateQuote(q.requestId,{customer_id:customerId});
  try{
    const estimateId=await createEstimate(sdk,meta,q,q.items[0],customerId,0);
    const message="Zapier returned an estimate ID. Check HOMEWORKS: verify ONE new $220 Final leaf cleanup line item, quantity 1 and correct rate before sending. Do not retry this one-time test.";
    await updateQuote(q.requestId,{status:"created",estimate_ids:[estimateId],message});
    return {status:200,body:{requestId:q.requestId,status:"created",customerId,
      estimateIds:[estimateId],message}};
  }catch(err){
    // Earlier attempts created real, blank drafts despite a Zapier output
    // parsing exception. Preserve the one-shot claim and NEVER retry SDK.
    const raw=String(err?.message||"Unknown action error");
    const secrets=[env.ZAPIER_CLIENT_ID,env.ZAPIER_CLIENT_SECRET,
      env.D2D_SUPABASE_SECRET_KEY,env.D2D_SUPABASE_SERVICE_ROLE_KEY,
      env.D2D_ADMIN_PIN].filter(x=>typeof x==="string"&&x.length>7);
    const redacted=secrets.reduce((v,x)=>v.split(x).join("[REDACTED]"),raw).slice(0,210);
    const message="One-time estimate was attempted. Zapier could not confirm the result: "+
      redacted+" Check the existing customer in HOMEWORKS for a NEW estimate with the $220 service line. Do NOT retry.";
    await updateQuote(q.requestId,{status:"review_required",customer_id:customerId,message}).catch(()=>{});
    return {status:409,body:{requestId:q.requestId,status:"review_required",customerId,
      estimateIds:[],message}};
  }
}
async function route(req,res){
  const origin=originFor(req),providedOrigin=req.headers.origin||"";
  if(providedOrigin&&!origin)return json(res,403,{error:"Origin not authorized."});
  if(req.method==="OPTIONS"){
    res.writeHead(204,{"Access-Control-Allow-Origin":origin,
      "Access-Control-Allow-Methods":"GET,POST,PUT,OPTIONS",
      "Access-Control-Allow-Headers":"Authorization,Content-Type,X-Admin-Pin",
      "Access-Control-Max-Age":"3600","Vary":"Origin"});return res.end();
  }
  const url=new URL(req.url,"http://localhost");
  if(url.pathname==="/health" && req.method==="GET")return json(res,200,{ok:true,service:"mn-lawn-pros-free-zapier",estimateMapping:"grouped-line-item-array-no-notes-v3",writeLock:"two-switch-owner-approval-v3",errorDiagnostics:"customer-preflight-v4",quoteHistory:"read-only-v1",estimateCreationPaused:HOMEWORKS_ESTIMATE_CREATION_PAUSED,estimateSchemaDiagnostics:"nested-array-v2",oneTimeTestSupported:true});
  if(!isConfigured())return json(res,503,{error:"Required private environment variables not configured."},origin);
  let user;
  try{user=await authorize(req);}catch(e){return json(res,e.status||500,{error:e.message},origin);}
  try{
    if(url.pathname==="/api/catalog" && req.method==="GET")return json(res,200,{catalog:await readCatalog()},origin);
    if(url.pathname==="/api/catalog" && req.method==="PUT"){
      if(user!==env.D2D_OWNER_USER_ID || !secureStringEq(req.headers["x-admin-pin"],env.D2D_ADMIN_PIN))
        return json(res,403,{error:"Owner PIN required."},origin);
      const catalog=validateCatalog(await readBody(req));
      await saveCatalog(catalog);return json(res,200,{catalog},origin);
    }
    if(url.pathname==="/api/homeworks/status" && req.method==="GET"){
      try{const sdk=sdkFactory();const meta=await discover(sdk);
        const ready=crmWritesEnabled();
        return json(res,200,{authorized:true,operationsReady:true,autoSendConfigured:false,
          mode:"zapier",liveWrites:ready,writeLockActive:!ready,estimateCreationPaused:HOMEWORKS_ESTIMATE_CREATION_PAUSED,
          oneTimeTestArmed:ownerArmedSingleTest()&&HOMEWORKS_ESTIMATE_CREATION_PAUSED,
          operationsReason:HOMEWORKS_ESTIMATE_CREATION_PAUSED
            ?(ownerArmedSingleTest()
              ?"Production CRM creation is paused. One protected $220 estimate test is armed for the EXISTING customer only. Owner PIN required. No retry after action."
              :"CRM creation is paused for safety. Read-only diagnostics work; if ready, deliberately enable BOTH Render approval switches for one protected test.")
            :(ready?"Live CRM draft creation approved. Review every line item in HOMEWORKS before sending.":"CRM creation is safety-locked. Requires BOTH ZAPIER_LIVE_WRITES=true and D2D_MANUAL_WRITE_APPROVAL=approved in Render. Read-only testing remains available."),
          actions:[meta.customerAction.title,meta.estimateAction.title]},origin);
      }catch(e){return json(res,200,{authorized:false,operationsReady:false,autoSendConfigured:false,
        mode:"zapier",operationsReason:String(e.message).slice(0,260)},origin);}
    }
    if(url.pathname==="/api/homeworks/diagnostics" && req.method==="GET"){
      // OWNER-ONLY and READ-ONLY. Diagnose Zapier field hierarchy after
      // HOMEWORKS created empty estimates with response parsing errors.
      // No SDK runAction, no CRM writes, no CRM record fetches.
      if(user!==env.D2D_OWNER_USER_ID)return json(res,403,{error:"Owner only."},origin);
      const sdk=sdkFactory(),meta=await discover(sdk);
      const inputFields=[];
      function inspect(fields,parents=[]){
        for(const f of Array.isArray(fields)?fields:[]){
          if(inputFields.length>=50)return;
          const entry={key:String(f.key||"").slice(0,100),title:String(f.title||"").slice(0,100),
            type:String(f.type||"").slice(0,40),parentFields:parents,
            required:Boolean(f.is_required),valueType:String(f.input_type||f.field_type||"").slice(0,40),
            hasChildren:Array.isArray(f.fields)&&f.fields.length>0};
          inputFields.push(entry);
          if(Array.isArray(f.fields)&&f.fields.length){
            inspect(f.fields,[...parents,entry.key||entry.title]);
          }
        }
      }
      inspect(meta.estimateFields);
      const sample={
        customer:{firstName:"Sample",lastName:"ReadOnly",email:"sample@example.invalid",phone:"7635550100"},
        property:{address:"123 Sample Road",city:"Example",zip:"55398"},
        sales:{rep:"Sample"}
      };
      const syntheticInputs=makeEstimateInputs(meta.estimateFields,sample,{
        title:"Final leaf cleanup",amount:220,description:"Remove and haul away leaves."
      },"SAMPLE-CUSTOMER-ID");
      // Discovery already fetched/validated Zapier's live JSON schema.
      // Reuse its verified shape; never run a CRM action for diagnostics.
      const verifiedMap=assertEstimateSchema(meta.estimateSchema,meta.estimateFields);
      const raw=meta.estimateSchema?.data??meta.estimateSchema;
      const obj=raw?.schema||raw?.input_schema||raw?.json_schema||raw;
      const props=obj?.properties||{};
      const itemSchema=props[verifiedMap.lineGroup]?.items||{};
      const schemaSummary={
        available:true,rootType:String(obj?.type||"").slice(0,50),
        topLevelKeys:Object.keys(props).slice(0,45),
        topLevelTypes:Object.fromEntries(Object.entries(props).slice(0,45).map(([k,v])=>[k,{
          type:String(v?.type||"").slice(0,30),
          nestedKeys:Object.keys(v?.properties||{}).slice(0,20)
        }])),
        requiredKeys:Array.isArray(obj?.required)?obj.required.slice(0,40):[],
        lineItemGroupKey:verifiedMap.lineGroup,
        lineItemArrayItemType:String(itemSchema.type||"").slice(0,30),
        lineItemArrayItemKeys:Object.keys(itemSchema.properties||{}).slice(0,25),
        lineItemArrayRequiredKeys:Array.isArray(itemSchema.required)?itemSchema.required.slice(0,20):[],
        possibleNestedMismatch:Object.keys(syntheticInputs).filter(k=>!Object.hasOwn(props,k)).slice(0,20),
        groupedLineItemValid:Array.isArray(syntheticInputs[verifiedMap.lineGroup])&&
          syntheticInputs[verifiedMap.lineGroup].length===1
      };
      return json(res,200,{
        safe:true,readOnly:true,estimateCreationPaused:HOMEWORKS_ESTIMATE_CREATION_PAUSED,
        actionKey:String(meta.estimateAction.key||"").slice(0,100),
        fields:inputFields,syntheticInputs,
        notesPresent:false,
        schemaSummary,
        warning:"Synthetic example only. No CRM actions were run, and the existing estimate drafts were not touched."
      },origin);
    }
    if(url.pathname==="/api/homeworks/test" && req.method==="POST"){
      const sdk=sdkFactory();const meta=await discover(sdk);
      // Validate that all currently required Create Customer fields can be
      // populated without writing a single customer record.
      makeCustomerInputs(meta.customerFields,{
        customer:{firstName:"Demo",lastName:"DryRun",email:"test@example.invalid",phone:"7635550100"},
        property:{address:"123 Example Street",city:"Example",zip:"55398"}
      });
      const mapped=assertEstimateSchema(meta.estimateSchema,meta.estimateFields);
      const sample=makeEstimateInputs(meta.estimateFields,{},{title:"Final leaf cleanup",amount:220,description:"Leaf removal"},"TEST-CUSTOMER-ID");
      const group=sample[mapped.lineGroup];
      return json(res,200,{ok:true,mode:"zapier",actions:[meta.customerAction.title,meta.estimateAction.title],
        lineItemsMapped:Array.isArray(group)&&group.length===1&&group[0][mapped.item]==="Final leaf cleanup"&&
          group[0][mapped.quantity]===1&&group[0][mapped.rate]===220,
        lineItemGroupKey:mapped.lineGroup,
        customerVisibleNotesUsed:false,
        message:"Read-only test passed: HOMEWORKS line items are mapped into the JSON schema's required array (one service, quantity 1, rate $220). Customer-visible notes are empty. No CRM records were created."},origin);
    }
    if(url.pathname==="/api/status" && req.method==="GET"){
      const catalog=await readCatalog();
      const active=crmWritesEnabled();
      const singleTest=HOMEWORKS_ESTIMATE_CREATION_PAUSED && ownerArmedSingleTest();
      const alreadyAttempted=singleTest ? Boolean(await getQuote(ONE_TIME_TEST_REQUEST_ID)) : false;
      if(active||singleTest&&!alreadyAttempted){
        try{await discover(sdkFactory());}catch{
          return json(res,200,{mode:"demo",catalog,reason:"Zapier connection not ready"},origin);
        }
      }
      return json(res,200,{
        mode:active?"zapier":(singleTest&&!alreadyAttempted?"one-time-test":"demo"),catalog,
        controlledTestAlreadyAttempted:alreadyAttempted,
        reason:singleTest
          ?(alreadyAttempted?"One-time test already attempted. Review HOMEWORKS; production CRM creation remains paused.":"One-time protected test ARMED for one existing customer and one $220 leaf estimate. Owner PIN required.")
          :(HOMEWORKS_ESTIMATE_CREATION_PAUSED?"Production CRM creation paused to prevent duplicate estimates.":"CRM creation requires both Render approval settings.")
      },origin);
    }
    // Read-only troubleshooting: list IDs already recorded for this signed-in
    // user. The response does NOT include private quote payloads or CRM keys.
    // Supabase remains server-only and RLS-protected.
    if(url.pathname==="/api/quotes/recent" && req.method==="GET"){
      const rows=await db("d2d_quote_state",{
        query:"user_id=eq."+encodeURIComponent(user)+
          "&select=request_id,status,customer_id,estimate_ids,message,created_at"+
          "&order=created_at.desc&limit=10"
      });
      const attempts=(Array.isArray(rows)?rows:[]).map(row=>({
        requestId:row.request_id,
        status:row.status,
        customerId:row.customer_id||null,
        estimateIds:Array.isArray(row.estimate_ids)?row.estimate_ids:[],
        message:String(row.message||"").slice(0,360),
        createdAt:row.created_at
      }));
      return json(res,200,{attempts,
        disclaimer:"Recorded action IDs are not proof an estimate exists in HOMEWORKS. Reconcile them in the CRM before retrying."},origin);
    }
    // The sole authorized write path while production CRM creation stays paused.
    // Requires owner login, owner PIN, TWO Render approval flags, an existing
    // indexed CRM customer, exactly one $220 leaf quote, and a globally fixed
    // one-time request ID with database PK deduplication.
    if(url.pathname==="/api/homeworks/one-time-test" && req.method==="POST"){
      if(!HOMEWORKS_ESTIMATE_CREATION_PAUSED || !ownerArmedSingleTest())
        return json(res,403,{error:"One-time CRM test is not armed. Ordinary CRM creation is still paused."},origin);
      if(user!==env.D2D_OWNER_USER_ID ||
         !secureStringEq(req.headers["x-admin-pin"],env.D2D_ADMIN_PIN))
        return json(res,403,{error:"Owner account and owner PIN are required for the one-time CRM test."},origin);
      // Cheap ledger check before expensive validation; never retry an action.
      const prior=await getQuote(ONE_TIME_TEST_REQUEST_ID);
      if(prior)return json(res,409,{...publicQuote(prior),
        message:"One-time HOMEWORKS test already attempted. Review your existing test customer's estimates; no additional action was run."},origin);
      const raw=await readBody(req);
      const q=validateOneTimeTestQuote(validateQuote(raw,await readCatalog()));
      const result=await runOneTimeTest(q,user);
      return json(res,result.status,result.body,origin);
    }
    if(url.pathname==="/api/quotes" && req.method==="POST"){
      if(HOMEWORKS_ESTIMATE_CREATION_PAUSED)return json(res,503,{error:"Estimate creation is paused to prevent duplicate HOMEWORKS estimates. Zapier is creating drafts but failing to confirm them. Check existing HOMEWORKS drafts; do not retry until integration response is repaired."},origin);
      if(!crmWritesEnabled())return json(res,503,{error:"CRM draft creation is safety-locked. Requires owner approval in BOTH Render environment settings: ZAPIER_LIVE_WRITES=true and D2D_MANUAL_WRITE_APPROVAL=approved."},origin);
      const q=validateQuote(await readBody(req),await readCatalog());
      const result=await runLiveQuote(q,user);
      return json(res,result.status,result.body,origin);
    }
    const match=/^\/api\/quotes\/([a-f\d-]{36})$/i.exec(url.pathname);
    if(match && req.method==="GET"){
      const row=await getQuote(match[1]);
      if(!row || row.user_id!==user)return json(res,404,{error:"Quote not found."},origin);
      return json(res,200,publicQuote(row),origin);
    }
    return json(res,404,{error:"Not found."},origin);
  }catch(err){
    console.error("Quote API error:",String(err?.message||err).slice(0,220));
    return json(res,err.status||503,{error:String(err.message||"Temporary CRM issue").slice(0,360)},origin);
  }
}
const server=http.createServer((req,res)=>{route(req,res).catch(err=>{
  console.error("Unhandled quote API error:",String(err?.message||err).slice(0,200));
  if(!res.headersSent)json(res,500,{error:"Unexpected backend failure."},originFor(req));else res.end();
});});
if(env.NODE_ENV!=="test")server.listen(port,env.D2D_HOST||"0.0.0.0",()=>{
  console.log("D2D free Zapier backend listening on "+port);
  const missing=missingRequiredEnvironmentKeys();
  if(missing.length)console.error("D2D SETUP: Missing environment variable NAMES only: "+missing.join(", "));
  else console.log("D2D SETUP: All required environment variable names are populated (not yet verifying key validity).");
});
export {server,route,secureStringEq};