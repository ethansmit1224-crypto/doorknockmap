import { createZapierSdk } from "@zapier/zapier-sdk";
const normalize = x => String(x ?? "").toLowerCase().replace(/[^a-z0-9]/g,"");
const flat = fields => (fields || []).flatMap(f => f.type === "fieldset" ? flat(f.fields) : (f.type === "input_field" ? [f] : []));
function fieldMap(fields, names) {
  const found = {};
  for (const [semantic, alternatives] of Object.entries(names)) {
    const match = flat(fields).find(f => alternatives.map(normalize).includes(normalize(f.title)) || alternatives.map(normalize).includes(normalize(f.key)));
    if (match) found[semantic] = match.key;
  }
  return found;
}
const customerNames = {
  business: ["Business Name"], first: ["First Name"], last: ["Last Name"],
  email: ["Email Address","Email"], phone: ["Phone Number","Phone"], mobile: ["Mobile Number","Mobile Phone"],
  address: ["Address"], city: ["City"], state: ["State"], zip: ["Postal Code","Zip Code","Zip"],
  country: ["Country"]
};
const estimateNames = {
  customer: ["Customer"], item: ["Item Name"], quantity: ["Item Quantity"], rate: ["Item Rate"],
  tax: ["Item Tax Percent","Tax Percent"], description: ["Item Description"],
  notes: ["Estimate Notes"], date: ["Estimate Date"]
};
const ensure = (condition, reason) => { if (!condition) throw Error(reason); };
export function chooseAction(actions, name, type) {
  const matches = (actions||[]).filter(a=>normalize(a.title)===normalize(name) && normalize(a.action_type || a.type)===normalize(type));
  ensure(matches.length===1, "HOMEWORKS action " + name + " not found uniquely in live Zapier catalog. Confirm connection and action availability.");
  return matches[0];
}
export function extractCRMId(response, label) {
  // The action result is documented as a paginated envelope. Never use the
  // Zapier action run ID as the HOMEWORKS customer/estimate ID.
  const roots = Array.isArray(response?.data) ? response.data : (response?.data ? [response.data] : []);
  const keyNames = label==="customer" ? ["customerid","id","customer_id"] : ["estimateid","id","estimate_id"];
  const matches = [];
  for (const root of roots.slice(0,5)) {
    const candidates = [root, root?.data, root?.result, root?.output, root?.fields].filter(x=>x && typeof x==="object");
    for(const candidate of candidates){
      for(const [key,value] of Object.entries(candidate)){
        if(keyNames.includes(normalize(key)) && (typeof value==="string" || typeof value==="number") && String(value).trim()) matches.push(String(value).trim());
      }
    }
  }
  const unique=[...new Set(matches)];
  return unique.length===1?unique[0]:null;
}
export function makeCustomerInputs(fields, q) {
  const map=fieldMap(fields,customerNames);
  ensure(map.first && map.address, "HOMEWORKS customer action fields changed; inspect live schema.");
  const entries = {
    first:q.customer.firstName,last:q.customer.lastName,email:q.customer.email,
    phone:q.customer.phone,mobile:q.customer.phone,address:q.property.address,
    city:q.property.city,state:"MN",zip:q.property.zip,country:"United States"
  };
  const out = {};
  for (const [name,value] of Object.entries(entries)) if(map[name] && value)out[map[name]]=value;
  // Some accounts mark business name required even for residential.
  if(map.business) out[map.business]=q.customer.firstName+" "+q.customer.lastName;
  for(const f of flat(fields))if(f.is_required && (out[f.key]===undefined || out[f.key]===""))throw Error("HOMEWORKS Create Customer requires unmapped field: "+f.title);
  return out;
}
/**
 * Verify HOMEWORKS' live Zapier Create Estimate action has separately addressable
 * customer + line-item fields. Never use the customer-visible "Estimate Notes"
 * field as a fallback for missing item fields.
 *
 * This checks SDK input metadata only: it cannot establish that HOMEWORKS
 * persisted the expected line item. The first actual draft still needs review.
 */
export function assertEstimateFieldMapping(fields){
  ensure((Array.isArray(fields)?fields:[]).some(f=>f?.type==="fieldset" && typeof f.key==="string" && Array.isArray(f.fields)),
    "HOMEWORKS Create Estimate is missing the line-item fieldset. Refusing a flat/incomplete estimate.");
  const map=fieldMap(fields,estimateNames);
  for(const semantic of ["customer","item","quantity","rate"]){
    ensure(typeof map[semantic]==="string" && map[semantic].length>0,
      "HOMEWORKS Create Estimate is missing the separate "+semantic+" field. Refusing to create an incomplete estimate.");
  }
  // HOMEWORKS' live Zapier schema says "line_item_group" is an ARRAY, with
  // Item Name/Quantity/Rate nested inside it. Flattening those child keys
  // caused blank real estimates even though the Zapier action was invoked.
  const groups=(Array.isArray(fields)?fields:[]).filter(f=>
    f?.type==="fieldset" && typeof f.key==="string" && Array.isArray(f.fields) &&
    [map.item,map.quantity,map.rate].every(k=>f.fields.some(child=>child?.key===k && child?.type==="input_field"))
  );
  ensure(groups.length===1,
    "HOMEWORKS Create Estimate must expose exactly one line-item fieldset with Item Name, Quantity, and Rate. Refusing a flat/note-only estimate.");
  const group=groups[0];
  const keys=["customer","item","quantity","rate"].map(k=>map[k]);
  ensure(new Set(keys).size===keys.length,
    "HOMEWORKS line-item fields overlap. Refusing to create an incorrect estimate.");
  ensure((fields||[]).some(f=>f.type==="input_field" && f.key===map.customer),
    "HOMEWORKS Customer must be a top-level estimate input.");
  if(map.notes)ensure(!keys.includes(map.notes) && group.key!==map.notes,
    "HOMEWORKS Estimate Notes must be separate from line-item fields.");
  for(const semantic of ["tax","description"]){
    if(map[semantic])ensure(group.fields.some(f=>f.key===map[semantic]),
      "HOMEWORKS "+semantic+" field is not within the required line-item group.");
  }
  return {...map,lineGroup:group.key,groupFields:group.fields};
}
export function assertEstimateSchema(schema,fields){
  const map=assertEstimateFieldMapping(fields);
  const raw=schema?.data??schema;
  const obj=raw?.schema||raw?.input_schema||raw?.json_schema||raw;
  ensure(obj?.type==="object" && obj?.properties && typeof obj.properties==="object",
    "HOMEWORKS Create Estimate JSON input schema is unavailable. Refusing unverified writes.");
  const properties=obj.properties;
  ensure(properties[map.customer] && properties[map.lineGroup]?.type==="array",
    "HOMEWORKS estimate schema does not define a top-level customer and line-item array.");
  for(const semantic of ["item","quantity","rate"]){
    ensure(!Object.hasOwn(properties,map[semantic]),
      "HOMEWORKS estimate schema unexpectedly exposes "+semantic+" as a root input. Review mapping.");
  }
  const mandatory=Array.isArray(obj.required)?obj.required:[];
  ensure(mandatory.every(k=>k===map.customer||k===map.lineGroup),
    "HOMEWORKS estimate schema contains unknown mandatory top-level inputs.");
  // Use the live field metadata to validate nested values. Some SDK schemas
  // don't provide resolved item properties, so only enforce when available.
  const itemSchema=properties[map.lineGroup]?.items;
  if(itemSchema?.properties){
    ensure([map.item,map.quantity,map.rate].every(k=>Object.hasOwn(itemSchema.properties,k)),
      "HOMEWORKS line-item array does not accept required Item Name, Quantity and Rate keys.");
    const required=Array.isArray(itemSchema.required)?itemSchema.required:[];
    ensure(required.every(k=>map.groupFields.some(f=>f.key===k)),
      "HOMEWORKS line-item array requires unexpected child inputs.");
  }
  return map;
}
export function makeEstimateInputs(fields, q, item, customerId) {
  const map=assertEstimateFieldMapping(fields);
  ensure(String(customerId||"").trim().length>0,"Customer ID missing; cannot prepare estimate.");
  ensure(typeof item.title==="string" && item.title.trim().length>0,
    "Service item name missing; cannot prepare estimate.");
  const rate=Number(item.amount);
  ensure(Number.isFinite(rate) && rate>0 && Math.round(rate*100)===rate*100,
    "Invalid line-item rate; estimate not created.");
  const row={
    [map.item]:item.title.trim(),
    [map.quantity]:1,
    [map.rate]:rate
  };
  if(map.tax)row[map.tax]=0;
  if(map.description && item.description)row[map.description]=item.description;
  // Explicitly follow the live JSON schema: array of ONE object rather than
  // top-level item_name/item_rate fields. The HOMEWORKS Zapier action supports
  // only one service item per estimate.
  const out={
    [map.customer]:String(customerId).trim(),
    [map.lineGroup]:[row]
  };
  if(map.date)out[map.date]=new Date().toISOString().slice(0,10);
  // Estimate Notes are customer-visible and must not contain internal notes.
  ensure(!map.notes || !Object.hasOwn(out,map.notes),
    "Internal notes accidentally mapped into customer-visible Estimate Notes.");
  for(const f of fields||[]){
    if(f?.type==="input_field" && f.is_required &&
       (out[f.key]===undefined || out[f.key]==="")){
      throw Error("HOMEWORKS Create Estimate requires unmapped top-level field: "+f.title);
    }
  }
  for(const f of map.groupFields){
    if(f?.type==="input_field" && f.is_required &&
       (row[f.key]===undefined || row[f.key]==="")){
      throw Error("HOMEWORKS Create Estimate requires unmapped line-item field: "+f.title);
    }
  }
  ensure(Array.isArray(out[map.lineGroup]) && out[map.lineGroup].length===1 &&
    row[map.item]===item.title.trim() && row[map.quantity]===1 && row[map.rate]===rate,
    "Prepared HOMEWORKS line-item array failed validation.");
  return out;
}

export function sdkFactory(env=process.env){
  if(!env.ZAPIER_CLIENT_ID || !env.ZAPIER_CLIENT_SECRET)throw Error("Zapier client credentials not configured. Add them privately in Render.");
  return createZapierSdk({credentials:{clientId:env.ZAPIER_CLIENT_ID,clientSecret:env.ZAPIER_CLIENT_SECRET}});
}
let cached=null, cacheUntil=0;
export async function discover(sdk,env=process.env){
  const now=Date.now();if(cached && now<cacheUntil)return cached;
  const app=env.ZAPIER_APP_KEY||"homeworks";
  const {data:connection}=await sdk.findFirstConnection({app,owner:"me",status:"active"});
  ensure(connection?.id,"Connect HOMEWORKS under Zapier > App Connections.");
  const {data:actions}=await sdk.listActions({app,maxItems:150});
  const customerAction=chooseAction(actions,"Create Customer","write");
  const estimateAction=chooseAction(actions,"Create Estimate","write");
  const [{data:customerFields},{data:estimateFields},{data:estimateSchema}]=await Promise.all([
    sdk.listActionInputFields({app,actionType:"write",action:customerAction.key,connection:connection.id,maxItems:100}),
    sdk.listActionInputFields({app,actionType:"write",action:estimateAction.key,connection:connection.id,maxItems:100}),
    sdk.getActionInputFieldsSchema({app,actionType:"write",action:estimateAction.key,connection:connection.id})
  ]);
  ensure(flat(customerFields).length>0 && flat(estimateFields).length>0,"HOMEWORKS Zapier input fields could not be read.");
  assertEstimateSchema(estimateSchema,estimateFields); // Validate nested line-item ARRAY against live schema before any CRM write.
  cached={app,connection:connection.id,customerAction,estimateAction,customerFields,estimateFields,estimateSchema};
  cacheUntil=now+5*60*1000;
  return cached;
}
export async function createCustomer(sdk,connection,q){
  const inputs=makeCustomerInputs(connection.customerFields,q);
  const result=await sdk.runAction({app:connection.app,actionType:"write",action:connection.customerAction.key,
    connection:connection.connection,inputs,idempotencyKey:"mnpros-customer-"+q.requestId,timeoutSeconds:55});
  const id=extractCRMId(result,"customer");
  if(!id)throw Error("Customer action completed without an identifiable CRM customer ID. Inspect Zapier activity before retrying.");
  return id;
}
export async function createEstimate(sdk,connection,q,item,customerId,index){
  const inputs=makeEstimateInputs(connection.estimateFields,q,item,customerId);
  const result=await sdk.runAction({app:connection.app,actionType:"write",action:connection.estimateAction.key,
    connection:connection.connection,inputs,idempotencyKey:"mnpros-estimate-"+q.requestId+"-"+index,timeoutSeconds:55});
  const id=extractCRMId(result,"estimate");
  if(!id)throw Error("Estimate action may have completed but did not return a CRM estimate ID. Check HOMEWORKS before retrying.");
  return id;
}
export function clearDiscoveryForTests(){cached=null;cacheUntil=0;}