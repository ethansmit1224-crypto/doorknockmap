import test from "node:test";
import assert from "node:assert/strict";
import {DEFAULT_CATALOG,validateQuote,validateCatalog} from "../catalog.mjs";
const uuid="e1e8b2db-651c-4790-a492-8907af44c613";
function payload(q) {
  return {
    requestId:uuid, customer:{firstName:"Test",lastName:"Homeowner",email:"test@example.com",phone:"7635550101"},
    property:{address:"123 Demo St",city:"Zimmerman",zip:"55398"},delivery:{channel:"email",consent:true},
    sales:{rep:"Test Rep",notes:"Gate on left"},
    quotes:q
  };
}
test("snow quotes use server price by car count, not client prices",()=>{
  const q=validateQuote(payload([{serviceId:"snow-seasonal",optionId:"snow-3",status:"quoted",customPrice:1}]));
  assert.equal(q.items[0].amount,815);assert.equal(q.items[0].taxIncluded,true);
});
test("4+-car package is $975 and standalone leaf minimum enforced",()=>{
  const snow=validateQuote(payload([{serviceId:"snow-seasonal",optionId:"snow-4plus",status:"quoted"}]));
  assert.equal(snow.items[0].amount,975);
  assert.throws(()=>validateQuote(payload([{serviceId:"leaf-cleanup",optionId:"custom",jobType:"standalone",customPrice:100,status:"quoted"}])),/minimum/);
});
test("qualified same-street leaf $110 requires verified date and anchor",()=>{
  const x={serviceId:"leaf-cleanup",optionId:"custom",jobType:"anchor",customPrice:110,status:"quoted",anchorVerified:true,anchorJobId:"L-145",requestedDate:"2026-12-01"};
  assert.equal(validateQuote(payload([x])).items[0].amount,110);
  assert.throws(()=>validateQuote(payload([{...x,anchorVerified:false}])),/anchor/);
});
test("labor estimate increases minimum",()=>{
  const x={serviceId:"leaf-cleanup",optionId:"leaf-2",jobType:"standalone",status:"quoted",estimatedManHours:4};
  assert.throws(()=>validateQuote(payload([x])),/minimum/);
});
test("cross-sell requires booked leaf and creates two lines",()=>{
  const leaf={serviceId:"leaf-cleanup",optionId:"leaf-2",jobType:"standalone",status:"sold"};
  const snow={serviceId:"snow-seasonal",optionId:"snow-2",status:"quoted"};
  assert.equal(validateQuote(payload([leaf,snow])).items.length,2);
  assert.throws(()=>validateQuote(payload([{...leaf,status:"quoted"},snow])),/cross-sell/);
});
test("catalog labels cannot change car counts, no negative price",()=>{
  const c=structuredClone(DEFAULT_CATALOG);c.snow.options[0].label="Long driveway";
  assert.throws(()=>validateCatalog(c),/snow/i);
  c.snow.options[0].label="2-car";c.leaf.options[0].amount=100;
  assert.throws(()=>validateCatalog(c),/minimum/);
});