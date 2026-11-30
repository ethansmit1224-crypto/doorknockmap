import test from "node:test";
import assert from "node:assert/strict";
import { validateOneTimeTestQuote, ONE_TIME_TEST_REQUEST_ID } from "../one-time-test.mjs";
import { DEFAULT_CATALOG, validateQuote } from "../catalog.mjs";

const base={
 requestId:"e1e8b2db-651c-4790-a492-8907af44c613",
 customer:{firstName:"Jane",lastName:"Test",email:"test@example.com",phone:"7635550102"},
 property:{address:"100 Example Rd",city:"Zimmerman",zip:"55398"},
 delivery:{channel:"email",consent:true},
 sales:{rep:"Test Rep"},
 quotes:[{serviceId:"leaf-cleanup",optionId:"leaf-1",jobType:"standalone",status:"quoted"}]
};
function normalized(x=base){return validateQuote(x,DEFAULT_CATALOG);}
test("one-time permit forces same globally reserved UUID and $220 leaf quote",()=>{
 const orig=normalized();
 const q=validateOneTimeTestQuote(orig);
 assert.equal(q.requestId,ONE_TIME_TEST_REQUEST_ID);
 assert.equal(q.items.length,1);
 assert.equal(q.items[0].amount,220);
 assert.equal(q.items[0].title,"Final leaf cleanup");
 assert.notEqual(q.requestId,orig.requestId);
 assert.match(q.requestId,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
});
test("blocks all snow, multiple services, customized price, other presets",()=>{
 const bad=[ 
  {...base,quotes:[{serviceId:"snow-seasonal",optionId:"snow-2",status:"quoted"}]},
  {...base,quotes:[{serviceId:"leaf-cleanup",optionId:"leaf-2",jobType:"standalone",status:"quoted"}]},
  {...base,quotes:[{serviceId:"leaf-cleanup",optionId:"custom",customPrice:220,jobType:"standalone",status:"quoted"}]},
  {...base,quotes:[{serviceId:"leaf-cleanup",optionId:"leaf-1",jobType:"standalone",status:"sold"},{serviceId:"snow-seasonal",optionId:"snow-2",status:"quoted"}]}
 ];
 for(const raw of bad){assert.throws(()=>validateOneTimeTestQuote(normalized(raw)),/one|standard|leaf/i);}
});
test("blocks missing contact info even for already normalized objects",()=>{
 const q=normalized();
 q.customer.phone="";
 q.customer.email="";
 assert.throws(()=>validateOneTimeTestQuote(q),/same customer phone\/email/);
});
test("unchanged original payload cannot change one-time UUID",()=>{
 const q=normalized();
 const x=validateOneTimeTestQuote(q);
 assert.notStrictEqual(x,q);
 assert.equal(q.requestId,base.requestId);
 assert.equal(x.requestId,ONE_TIME_TEST_REQUEST_ID);
});
