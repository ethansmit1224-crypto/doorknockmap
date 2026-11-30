// A single controlled Create Estimate test for an EXISTING HOMEWORKS customer.
// No production quote creation is unlocked by this module.
export const ONE_TIME_TEST_REQUEST_ID = "b5a9c227-c0e5-41b5-a735-18cdbff9bd24";
export function validateOneTimeTestQuote(q) {
  if (!q || !Array.isArray(q.items) || q.items.length !== 1) {
    throw Object.assign(new Error("Controlled test supports exactly one leaf cleanup service."), { status: 400 });
  }
  const item = q.items[0];
  if (item.serviceId !== "leaf-cleanup" || item.amount !== 220 ||
      item.optionId !== "leaf-1" || item.title !== "Final leaf cleanup") {
    throw Object.assign(new Error("Controlled test is limited to the existing customer and the standard $220 leaf cleanup preset."), { status: 400 });
  }
  if (!q.customer?.email && !q.customer?.phone) {
    throw Object.assign(new Error("Use the same customer phone/email as your earlier HOMEWORKS test."), { status: 400 });
  }
  return { ...q, requestId: ONE_TIME_TEST_REQUEST_ID };
}
