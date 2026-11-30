import test from "node:test";
import assert from "node:assert/strict";
import {chooseAction,extractCRMId,makeCustomerInputs,makeEstimateInputs,assertEstimateFieldMapping,assertEstimateSchema,createEstimate} from "../zapier.mjs";
const actions=[{title:"Create Customer",action_type:"write",key:"key_from_live_catalog_1"},
  {title:"Create Estimate",action_type:"write",key:"create_estimate"}];
const fields=(titles)=>titles.map((t,i)=>({type:"input_field",title:t,key:"field"+i,is_required:["Business Name","Customer"].includes(t)}));
const q={requestId:"e1e8b2db-651c-4790-a492-8907af44c613",
  customer:{firstName:"Jane",lastName:"Demo",email:"jane@example.com",phone:"7635550102"},
  property:{address:"10 Maple Rd",city:"Zimmerman",zip:"55398"},
  sales:{rep:"Sales Rep",notes:"Private property gate"}};
const liveFields=[
 {key:"customer",title:"Customer",type:"input_field",is_required:true},
 {key:"estimate_number",title:"Estimate Number",type:"input_field",is_required:false},
 {key:"estimate_date",title:"Estimate Date",type:"input_field",is_required:false},
 {key:"line_item_group",title:"Line Item Group",type:"fieldset",is_required:false,fields:[
  {key:"item_name",title:"Item Name",type:"input_field",is_required:true},
  {key:"item_quantity",title:"Item Quantity",type:"input_field",is_required:true},
  {key:"item_rate",title:"Item Rate",type:"input_field",is_required:true},
  {key:"item_tax_percent",title:"Item Tax Percent",type:"input_field",is_required:false},
  {key:"item_description",title:"Item Description",type:"input_field",is_required:false}
 ]},
 {key:"discount_percent",title:"Discount Percent",type:"input_field",is_required:false},
 {key:"estimate_notes",title:"Estimate Notes",type:"input_field",is_required:false}
];
// Exactly the significant parts of the real HOMEWORKS JSON schema returned
// by Zapier in the authenticated Nov 29 read-only diagnostic.
const liveSchema={
 type:"object",properties:{
  customer:{type:"string"},
  estimate_number:{type:"string"},
  estimate_date:{type:"string"},
  discount_percent:{type:"number"},
  estimate_notes:{type:"string"},
  line_item_group:{type:"array",items:{type:"object",properties:{
   item_name:{type:"string"},item_quantity:{type:"number"},item_rate:{type:"number"},
   item_tax_percent:{type:"number"},item_description:{type:"string"}
  },required:["item_name","item_quantity","item_rate"]}}
 },required:["customer","line_item_group"]
};
const leaf={title:"Final leaf cleanup",amount:220,description:"Blow out beds, collect leaves and haul away.",notes:"Private internal note"};

test("selects live actions by type and title",()=>{
 assert.equal(chooseAction(actions,"Create Estimate","write").key,"create_estimate");
 assert.throws(()=>chooseAction([],"Create Estimate","write"),/not found/);
});
test("create customer uses published live input names",()=>{
 const inputs=makeCustomerInputs(fields(["Business Name","First Name","Last Name","Email Address","Mobile Number","Address","City","State","Postal Code"]),q);
 assert.equal(inputs.field0,"Jane Demo");
 assert.equal(inputs.field1,"Jane");
 assert.equal(inputs.field4,"7635550102");
});
test("HOMEWORKS schema validates nested line-item group and rejects flat line item schema",()=>{
 const mapped=assertEstimateSchema(liveSchema,liveFields);
 assert.equal(mapped.lineGroup,"line_item_group");
 const wrong=structuredClone(liveSchema);
 wrong.properties.line_item_group={type:"object"};
 assert.throws(()=>assertEstimateSchema(wrong,liveFields),/line-item array/);
 const flatSchema={type:"object",properties:{customer:{type:"string"},item_name:{type:"string"},item_quantity:{type:"number"},item_rate:{type:"number"}},required:["customer"]};
 assert.throws(()=>assertEstimateSchema(flatSchema,liveFields),/line-item array/);
});
test("one real item is inside line_item_group array; NO root item keys or visible notes",()=>{
 const result=makeEstimateInputs(liveFields,q,leaf,"3196489");
 assert.deepEqual(result,{
  customer:"3196489",
  line_item_group:[{
   item_name:"Final leaf cleanup",
   item_quantity:1,
   item_rate:220,
   item_tax_percent:0,
   item_description:"Blow out beds, collect leaves and haul away."
  }],
  estimate_date:result.estimate_date
 });
 assert.match(result.estimate_date,/^\d{4}-\d{2}-\d{2}$/);
 for(const key of ["item_name","item_rate","item_quantity","item_description","estimate_notes"]){
  assert.equal(result[key],undefined,"Must not send "+key+" as top-level value");
 }
 assert.ok(!JSON.stringify(result).includes(q.sales.notes));
 assert.ok(!JSON.stringify(result).includes(q.property.address));
 assert.ok(!JSON.stringify(result).includes(leaf.notes));
});
test("snow quote also has exactly one grouped item with numeric rate, qty and zero tax",()=>{
 const result=makeEstimateInputs(liveFields,q,{
  title:"Seasonal snow removal - 3-car driveway",amount:815,
  description:"Nov 1 to Apr 1, snow service",taxIncluded:true
 },"3196489");
 const rows=result.line_item_group;
 assert.equal(rows.length,1);
 assert.equal(rows[0].item_quantity,1);
 assert.equal(rows[0].item_rate,815);
 assert.equal(rows[0].item_tax_percent,0);
});
test("fail closed if fieldset is absent, wrong, or child is missing",()=>{
 const missing=liveFields.filter(f=>f.key!=="line_item_group");
 assert.throws(()=>assertEstimateFieldMapping(missing),/line-item fieldset/);
 const wrongGroup=structuredClone(liveFields);
 wrongGroup[3].fields=wrongGroup[3].fields.filter(f=>f.key!=="item_rate");
 assert.throws(()=>assertEstimateFieldMapping(wrongGroup),/separate rate field/);
 const extra=structuredClone(liveFields);
 extra[3].fields.push({key:"undisclosed",title:"Additional required value",type:"input_field",is_required:true});
 assert.throws(()=>makeEstimateInputs(extra,q,leaf,"3196489"),/unmapped line-item field/);
});
test("fail closed on invalid price, missing customer, unexpected required visible notes",()=>{
 assert.throws(()=>makeEstimateInputs(liveFields,q,{...leaf,amount:0},"3196489"),/Invalid line-item rate/);
 assert.throws(()=>makeEstimateInputs(liveFields,q,{...leaf,amount:220.123},"3196489"),/Invalid line-item rate/);
 assert.throws(()=>makeEstimateInputs(liveFields,q,leaf,""),/Customer ID missing/);
 const noteRequired=structuredClone(liveFields);
 noteRequired.at(-1).is_required=true;
 assert.throws(()=>makeEstimateInputs(noteRequired,q,leaf,"3196489"),/Estimate Notes/);
});
test("SDK receives grouped line items, no internal notes; no actual CRM call",async()=>{
 let submitted=null;
 const result=await createEstimate({runAction:async inputs=>{submitted=inputs;return {data:[{data:{id:"ESTIMATE-123"}}]};}},
   {app:"homeworks",estimateAction:{key:"create_estimate"},connection:"stub",estimateFields:liveFields},
   q,leaf,"3196489",0);
 assert.equal(result,"ESTIMATE-123");
 assert.deepEqual(Object.keys(submitted.inputs.line_item_group[0]).sort(),
  ["item_description","item_name","item_quantity","item_rate","item_tax_percent"].sort());
 assert.equal(submitted.inputs.line_item_group[0].item_rate,220);
 assert.equal(submitted.inputs.estimate_notes,undefined);
});
test("never mistake Zapier action-run ID for HOMEWORKS estimate ID",()=>{
 assert.equal(extractCRMId({meta:{id:"zapier-action-run"},data:[{data:{id:"HOMEWORKS-55"}}]},"estimate"),"HOMEWORKS-55");
 assert.equal(extractCRMId({meta:{id:"zapier-action-run"},data:[{ok:true}]},"estimate"),null);
});
