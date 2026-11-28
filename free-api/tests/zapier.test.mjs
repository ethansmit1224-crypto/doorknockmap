import test from "node:test";
import assert from "node:assert/strict";
import {chooseAction,extractCRMId,makeCustomerInputs,makeEstimateInputs} from "../zapier.mjs";
const actions=[{title:"Create Customer",action_type:"write",key:"key_from_live_catalog_1"},
  {title:"Create Estimate",action_type:"write",key:"key_from_live_catalog_2"}];
const fields=(titles)=>titles.map((t,i)=>({type:"input_field",title:t,key:"field"+i,is_required:["Business Name","Customer","Item Name","Item Quantity","Item Rate"].includes(t)}));
const q={customer:{firstName:"Jane",lastName:"Demo",email:"jane@example.com",phone:"7635550102"},
 property:{address:"10 Maple Rd",city:"Zimmerman",zip:"55398"},sales:{rep:"Sales Rep",notes:"Back gate"}};
test("action selection uses metadata, never guessed action keys",()=>{
 assert.equal(chooseAction(actions,"Create Estimate","write").key,"key_from_live_catalog_2");
 assert.throws(()=>chooseAction([], "Create Estimate","write"),/not found/);
});
test("customer input map matches dynamically published labels",()=>{
 const input=makeCustomerInputs(fields(["Business Name","First Name","Last Name","Email Address","Mobile Number","Address","City","State","Postal Code"]),q);
 assert.equal(input.field0,"Jane Demo");assert.equal(input.field1,"Jane");assert.equal(input.field4,"7635550102");
});
test("estimate uses tax percent zero for tax-inclusive snow",()=>{
 const result=makeEstimateInputs(fields(["Customer","Item Name","Item Quantity","Item Rate","Item Tax Percent","Item Description","Estimate Notes"]),q,
 {title:"Seasonal snow 3-car",amount:815,notes:"tax included",description:"Season",taxIncluded:true,requestedDate:""}, "456");
 assert.equal(result.field0,"456");assert.equal(result.field3,815);assert.equal(result.field4,0);
 assert.match(result.field6,/manually review and send/);
});
test("SDK run id never substitutes for CRM ID",()=>{
 assert.equal(extractCRMId({meta:{id:"zapier-action-run"},data:[{data:{id:"HOMEWORKS-55"}}]},"estimate"),"HOMEWORKS-55");
 assert.equal(extractCRMId({meta:{id:"zapier-action-run"},data:[{ok:true}]},"estimate"),null);
});