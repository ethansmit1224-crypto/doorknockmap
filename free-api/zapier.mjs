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
export function makeEstimateInputs(fields, q, item, customerId) {
  const map=fieldMap(fields,estimateNames);
  ensure(map.customer && map.item && map.quantity && map.rate, "HOMEWORKS estimate action fields changed; inspect live schema.");
  const note=[item.notes, "Property: "+q.property.address+", "+q.property.city+", MN "+q.property.zip,
    "Rep: "+(q.sales.rep||"MN Lawn Pros"), q.sales.notes?"Property notes: "+q.sales.notes:"",
    item.requestedDate?"Requested service date: "+item.requestedDate:"",
    item.taxIncluded?"Seasonal snow rate is tax-inclusive. Confirm HOMEWORKS does NOT add tax.":"",
    "Created by DoorKnockMap; manually review and send in HOMEWORKS."].filter(Boolean).join("\n");
  const entries={customer:customerId,item:item.title,quantity:1,rate:item.amount,tax:0,description:item.description,notes:note,date:new Date().toISOString().slice(0,10)};
  const out={};for(const [name,value] of Object.entries(entries))if(map[name])out[map[name]]=value;
  for(const f of flat(fields))if(f.is_required && (out[f.key]===undefined || out[f.key]===""))throw Error("HOMEWORKS Create Estimate requires unmapped field: "+f.title);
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
  const [{data:customerFields},{data:estimateFields}]=await Promise.all([
    sdk.listActionInputFields({app,actionType:"write",action:customerAction.key,connection:connection.id,maxItems:100}),
    sdk.listActionInputFields({app,actionType:"write",action:estimateAction.key,connection:connection.id,maxItems:100})
  ]);
  ensure(flat(customerFields).length>0 && flat(estimateFields).length>0,"HOMEWORKS Zapier input fields could not be read.");
  cached={app,connection:connection.id,customerAction,estimateAction,customerFields,estimateFields};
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