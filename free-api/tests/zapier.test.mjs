import test from "node:test";
import assert from "node:assert/strict";
import {chooseAction,extractCRMId,makeCustomerInputs,makeEstimateInputs,assertEstimateFieldMapping} from "../zapier.mjs";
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
test("estimate writes a real separate line item and no customer-visible notes",()=>{
 const inputFields=fields(["Customer","Item Name","Item Quantity","Item Rate","Item Tax Percent","Item Description","Estimate Notes"]);
 const result=makeEstimateInputs(inputFields,q,
 {title:"Seasonal snow removal - 3-car driveway",amount:815,notes:"internal notes must remain private",description:"Full-season driveway, walkways and plow ridge",taxIncluded:true,requestedDate:""}, "456");
 assert.deepEqual(result,{
   field0:"456",
   field1:"Seasonal snow removal - 3-car driveway",
   field2:1,
   field3:815,
   field4:0,
   field5:"Full-season driveway, walkways and plow ridge"
 });
 assert.equal(result.field6,undefined,"Estimate Notes must be completely omitted, not blanked to a long internal explanation");
 assert.ok(!JSON.stringify(result).includes(q.sales.notes));
 assert.ok(!JSON.stringify(result).includes(q.property.address));
});
test("HOMEWORKS missing rate/name fields fails closed instead of stuffing notes",()=>{
 const item={title:"Leaf cleanup",amount:320,description:"All leaves hauled away"};
 const missingRate=fields(["Customer","Item Name","Item Quantity","Estimate Notes"]);
 assert.throws(()=>assertEstimateFieldMapping(missingRate),/separate rate field/);
 assert.throws(()=>makeEstimateInputs(missingRate,q,item,"456"),/separate rate field/);
 const missingItem=fields(["Customer","Item Quantity","Item Rate","Estimate Notes"]);
 assert.throws(()=>makeEstimateInputs(missingItem,q,item,"456"),/separate item field/);
});
test("HOMEWORKS overlapping fields and bad pricing reject before write",()=>{
 const item={title:"Leaf cleanup",amount:320,description:"All leaves hauled away"};
 const duplicate=fields(["Customer","Item Name","Item Quantity","Item Rate"]);
 duplicate[3].key=duplicate[1].key;
 assert.throws(()=>makeEstimateInputs(duplicate,q,item,"456"),/overlap/);
 const valid=fields(["Customer","Item Name","Item Quantity","Item Rate"]);
 assert.throws(()=>makeEstimateInputs(valid,q,{...item,amount:0},"456"),/Invalid line-item rate/);
 assert.throws(()=>makeEstimateInputs(valid,q,{...item,amount:320.123},"456"),/Invalid line-item rate/);
 assert.throws(()=>makeEstimateInputs(valid,q,item,""),/Customer ID missing/);
});
test("HOMEWORKS unexpected required customer-visible notes causes a safe error",()=>{
 const f=fields(["Customer","Item Name","Item Quantity","Item Rate","Estimate Notes"]);
 f[4].is_required=true;
 assert.throws(()=>makeEstimateInputs(f,q,{title:"Leaf cleanup",amount:320,description:"Scope"},"456"),/requires unmapped field: Estimate Notes/);
});
test("SDK run id never substitutes for CRM ID",()=>{
 assert.equal(extractCRMId({meta:{id:"zapier-action-run"},data:[{data:{id:"HOMEWORKS-55"}}]},"estimate"),"HOMEWORKS-55");
 assert.equal(extractCRMId({meta:{id:"zapier-action-run"},data:[{ok:true}]},"estimate"),null);
});