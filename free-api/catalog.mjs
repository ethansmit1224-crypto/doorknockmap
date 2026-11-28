// Shared pricing and quote validation. No HOMEWORKS credentials or API calls here.
export const DEFAULT_CATALOG = {
  leaf: {
    serviceId: "leaf-cleanup",
    name: "Final leaf cleanup",
    description: "Blow out beds and rock beds, clear property, vacuum/collect leaves, haul away debris.",
    options: [
      { id: "leaf-1", label: "Quick quote 1", amount: 220 },
      { id: "leaf-2", label: "Quick quote 2", amount: 320 },
      { id: "leaf-3", label: "Quick quote 3", amount: 440 }
    ]
  },
  snow: {
    serviceId: "snow-seasonal",
    name: "Full-season residential snow removal",
    description: "Nov 1-Apr 1, unlimited events of 1 inch or more. Driveway, sidewalks, main walkways, steps, city plow ridge. Snowblowers and shovels only. Overnight snow goal: clear by 6 AM. Route subject to owner approval.",
    pricesTaxIncluded: true,
    options: [
      { id: "snow-2", label: "2-car", amount: 705 },
      { id: "snow-3", label: "3-car", amount: 815 },
      { id: "snow-4plus", label: "4+-car", amount: 975 }
    ]
  },
  rules: { leafStandaloneMin: 220, leafAnchorMin: 110, manHourRate: 110 }
};
const text = (x, max = 200) => String(x ?? "").trim().slice(0, max);
const money = (n) => Math.round(Number(n) * 100) / 100;
const fail = (message) => { throw Object.assign(new Error(message), {status: 400}); };
export function validateCatalog(next) {
  if (!next || !next.leaf || !next.snow || !next.rules) fail("Invalid catalog.");
  for (const [key,value] of Object.entries(DEFAULT_CATALOG.rules)) if (next.rules[key] !== value) fail("Pricing safety rules cannot be changed.");
  for (const type of ["leaf", "snow"]) {
    const expected = DEFAULT_CATALOG[type].options;
    const received = next[type]?.options;
    if (!Array.isArray(received) || received.length !== expected.length) fail("Exactly three prices per service are required.");
    received.forEach((o, i) => {
      if (o.id !== expected[i].id || !text(o.label, 80) || !Number.isFinite(o.amount) || o.amount <= 0 || money(o.amount) !== o.amount) fail("Invalid price button.");
      if (type === "snow" && o.label !== expected[i].label) fail("Snow packages must stay 2-car, 3-car and 4+-car.");
      if (type === "leaf" && o.amount < next.rules.leafStandaloneMin) fail("Leaf preset below standalone minimum.");
    });
  }
  return {leaf: {...DEFAULT_CATALOG.leaf, options: next.leaf.options.map(o => ({id:o.id,label:text(o.label,80),amount:o.amount}))},
    snow: {...DEFAULT_CATALOG.snow, options: next.snow.options.map(o => ({id:o.id,label:o.label,amount:o.amount}))},
    rules: DEFAULT_CATALOG.rules};
}
export function validateQuote(raw, catalog = DEFAULT_CATALOG) {
  if (!raw || typeof raw !== "object") fail("Quote payload is required.");
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(String(raw.requestId))) fail("Invalid request ID.");
  if (raw.delivery?.consent !== true) fail("Homeowner consent is required.");
  const customer = {
    firstName:text(raw.customer?.firstName,70),
    lastName:text(raw.customer?.lastName,70),
    phone:text(raw.customer?.phone,25),
    email:text(raw.customer?.email,160).toLowerCase()
  };
  if (!customer.firstName) fail("First name required.");
  if (!customer.phone && !customer.email) fail("Phone or email required.");
  if (customer.phone && !/^\+?[\d ().-]{10,25}$/.test(customer.phone)) fail("Invalid phone number.");
  if (customer.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) fail("Invalid email.");
  const property = {
    address:text(raw.property?.address,180), city:text(raw.property?.city,100),
    state:"MN", zip:text(raw.property?.zip,12)
  };
  if (property.address.length < 5 || !property.city) fail("Full street address and city required.");
  if (property.zip && !/^\d{5}(-\d{4})?$/.test(property.zip)) fail("Invalid ZIP code.");
  const qs = raw.quotes;
  if (!Array.isArray(qs) || qs.length < 1 || qs.length > 2) fail("Choose one or two services.");
  if (new Set(qs.map(q=>q?.serviceId)).size !== qs.length) fail("Duplicate service.");
  const items = qs.map(q => {
    if (!["leaf-cleanup", "snow-seasonal"].includes(q?.serviceId)) fail("Unsupported service.");
    const isSnow = q.serviceId === "snow-seasonal";
    const kind = isSnow ? "snow" : "leaf";
    const option = catalog[kind].options.find(o => o.id === q.optionId);
    if (!option && !(kind === "leaf" && q.optionId === "custom")) fail("Invalid package.");
    let amount = option ? Number(option.amount) : Number(q.customPrice);
    if (!Number.isFinite(amount) || amount <= 0 || money(amount) !== amount) fail("Invalid quote amount.");
    let title = "", notes = "", description = catalog[kind].description;
    if (isSnow) {
      title = "Seasonal snow removal - " + option.label + " driveway";
      notes = "Seasonal price includes tax. Customer must receive HOMEWORKS estimate manually. Route activation subject to owner approval.";
    } else {
      const anchor = q.jobType === "anchor";
      if (!anchor && q.jobType !== "standalone") fail("Invalid leaf job type.");
      if (anchor && (!q.anchorVerified || !text(q.anchorJobId,80) || !/^\d{4}-\d{2}-\d{2}$/.test(q.requestedDate || ""))) fail("Same-street discount requires verified anchor job number and same service date.");
      const hours = q.estimatedManHours === null || q.estimatedManHours === undefined ? 0 : Number(q.estimatedManHours);
      if (!Number.isFinite(hours) || hours < 0 || hours > 99) fail("Invalid estimated man-hours.");
      const floor = Math.max(anchor ? catalog.rules.leafAnchorMin : catalog.rules.leafStandaloneMin, money(hours * catalog.rules.manHourRate));
      if (amount < floor) fail("Price below leaf cleanup minimum/labor rate.");
      title = anchor ? "Final leaf cleanup - same-street add-on" : "Final leaf cleanup";
      notes = anchor ? "Verified same street/date anchor: " + text(q.anchorJobId,80) : "Standalone cleanup";
    }
    if (!["quoted","sold"].includes(q.status)) fail("Invalid sale status.");
    return {
      serviceId:q.serviceId, optionId:q.optionId, title, amount, description,
      notes, status:q.status, requestedDate:text(q.requestedDate,12),
      taxIncluded:isSnow
    };
  });
  if (items.length === 2 && (!items.some(x=>x.serviceId==="leaf-cleanup"&&x.status==="sold") || !items.some(x=>x.serviceId==="snow-seasonal"))) fail("Snow cross-sell allowed only after booking a leaf cleanup.");
  return {
    requestId: String(raw.requestId), customer, property, items,
    sales:{rep:text(raw.sales?.rep,80),doorId:text(raw.sales?.doorId,80),notes:text(raw.sales?.notes,1000)},
    delivery:{channel:text(raw.delivery?.channel,8),consent:true}
  };
}
export function estimateInputs(item, customerId, customer, property, rep) {
  return {
    customer: customerId, itemName:item.title, itemQuantity:1, itemRate:item.amount,
    itemTaxPercent:0, itemDescription:item.description,
    estimateNotes: [
      item.notes,
      "Property: " + property.address + ", " + property.city + ", MN " + property.zip,
      "Sales rep: " + (rep || "MN Lawn Pros"),
      item.requestedDate ? "Requested date: " + item.requestedDate : "",
      item.taxIncluded ? "Do not add tax; quoted seasonal price is tax-inclusive." : "",
      "Draft only. Send to homeowner manually in HOMEWORKS."
    ].filter(Boolean).join("\n")
  };
}