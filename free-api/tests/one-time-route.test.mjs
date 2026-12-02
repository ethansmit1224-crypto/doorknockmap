import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { ONE_TIME_TEST_REQUEST_ID } from "../one-time-test.mjs";

Object.assign(process.env,{
 NODE_ENV:"test",
 D2D_OWNER_USER_ID:"owner-1",
 D2D_ADMIN_PIN:"123456",
 D2D_SUPABASE_URL:"https://test-project.supabase.co",
 D2D_SUPABASE_PUBLISHABLE_KEY:"sb_publishable_test",
 D2D_SUPABASE_SECRET_KEY:"sb_secret_test",
 ZAPIER_CLIENT_ID:"client_test",
 ZAPIER_CLIENT_SECRET:"secret_test",
 D2D_HOMEWORKS_MODE:"test",
 ZAPIER_LIVE_WRITES:"true",
 D2D_MANUAL_WRITE_APPROVAL:"approved"
});
let calls=[];
const oldFetch=globalThis.fetch;
globalThis.fetch=async (url,opts)=>{
 calls.push({url:String(url),method:opts?.method||"GET"});
 if(String(url).endsWith("/auth/v1/user"))return new Response(JSON.stringify({id:"owner-1"}),{status:200});
 if(String(url).includes("/rest/v1/d2d_quote_state?")){
  const row={request_id:ONE_TIME_TEST_REQUEST_ID,user_id:"owner-1",status:"review_required",
    customer_id:"TEST-CUST",estimate_ids:[],message:"One-time test was already used"};
  return new Response(JSON.stringify([row]),{status:200});
 }
 throw Error("Unexpected external call in no-write route test");
};
const {route}=await import("../server.mjs");
function req(path,pin="123456"){
 const request=Readable.from([]);
 request.url=path;
 request.method="POST";
 request.headers={authorization:"Bearer token-test",origin:"https://ethansmit1224-crypto.github.io",
  ...(pin?{"x-admin-pin":pin}:{})};
 return request;
}
async function call(path,pin){
 let status=0,responseText="";
 const res={headersSent:false,writeHead(s){status=s;this.headersSent=true;},end(t){responseText=String(t||"");}};
 await route(req(path,pin),res);
 return {status,body:JSON.parse(responseText)};
}
test("normal POST /api/quotes remains locked even with both Render switches enabled",async()=>{
 calls=[];
 const r=await call("/api/quotes");
 assert.equal(r.status,503);
 assert.match(r.body.error,/paused/);
 assert.ok(calls.every(c=>c.url.endsWith("/auth/v1/user")));
});
test("one-time test requires owner PIN without contacting CRM",async()=>{
 calls=[];
 const r=await call("/api/homeworks/one-time-test","bad-pin");
 assert.equal(r.status,403);
 assert.ok(calls.every(c=>c.url.endsWith("/auth/v1/user")));
});
test("already attempted one-time test returns 409 without any second SDK or CRM action",async()=>{
 calls=[];
 const r=await call("/api/homeworks/one-time-test");
 assert.equal(r.status,409);
 assert.match(r.body.message,/already attempted/i);
 assert.equal(r.body.customerId,"TEST-CUST");
 assert.ok(calls.some(c=>c.url.includes("d2d_quote_state?request_id=eq.")));
 assert.ok(calls.every(c=>c.method==="GET"));
});
test("production requires both approvals and allows normal quote validation once approved",async()=>{
 process.env.D2D_HOMEWORKS_MODE="production";
 process.env.D2D_MANUAL_WRITE_APPROVAL="locked";
 try{
  calls=[];
  const locked=await call("/api/quotes");
  assert.equal(locked.status,503);
  assert.match(locked.body.error,/both Render environment settings/i);

  process.env.D2D_MANUAL_WRITE_APPROVAL="approved";
  const quote=await call("/api/quotes");
  assert.equal(quote.status,400);
  assert.match(quote.body.error,/invalid JSON/i);

  const oneTime=await call("/api/homeworks/one-time-test");
  assert.equal(oneTime.status,403);
  assert.ok(calls.every(c=>c.url.endsWith("/auth/v1/user")));
 }finally{
  process.env.D2D_HOMEWORKS_MODE="test";
  process.env.D2D_MANUAL_WRITE_APPROVAL="approved";
 }
});
test.after(()=>{
 globalThis.fetch=oldFetch;
});
