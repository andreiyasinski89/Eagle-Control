// Creates the product and the monthly plan (10 USD, no built-in trial: the 7 days are ours) in PayPal and prints the plan id.
// Usage (PowerShell), the keys are read from the environment, never from the command line and never printed:
//   $env:PAYPAL_ENV="sandbox"; $env:PAYPAL_CLIENT_ID="..."; $env:PAYPAL_CLIENT_SECRET="..."; node scripts/paypal-setup.mjs
// Sandbox and live are separate worlds: run it once for each and put each plan id into the matching Vercel environment.
const env = process.env.PAYPAL_ENV === "live" ? "live" : "sandbox";
const id = process.env.PAYPAL_CLIENT_ID;
const secret = process.env.PAYPAL_CLIENT_SECRET;
if (!id || !secret) {
  console.error("Set PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET in this console first (see docs/PAYPAL.ru.md).");
  process.exit(1);
}
const base = env === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";

async function call(method, path, body, headers = {}) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

const tok = await fetch(base + "/v1/oauth2/token", { method: "POST", headers: { authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"), "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=client_credentials" });
if (!tok.ok) throw new Error(`PayPal did not accept the keys (${tok.status}). Check that the keys are from the ${env} tab.`);
const auth = { authorization: `Bearer ${(await tok.json()).access_token}` };

console.log(`PayPal ${env}`);
const product = await call("POST", "/v1/catalogs/products", { name: "MLM CRM", description: "MLM CRM subscription", type: "SERVICE", category: "SOFTWARE" }, { ...auth, "PayPal-Request-Id": `mlmcrm-product-${env}-1` });
console.log("Product:", product.id);
const plan = await call(
  "POST",
  "/v1/billing/plans",
  {
    product_id: product.id,
    name: "MLM CRM monthly",
    description: "10 USD a month",
    status: "ACTIVE",
    billing_cycles: [{ frequency: { interval_unit: "MONTH", interval_count: 1 }, tenure_type: "REGULAR", sequence: 1, total_cycles: 0, pricing_scheme: { fixed_price: { value: "10.00", currency_code: "USD" } } }],
    payment_preferences: { auto_bill_outstanding: true, payment_failure_threshold: 3 },
  },
  { ...auth, "PayPal-Request-Id": `mlmcrm-plan-${env}-1` },
);
console.log("\nPlan id (put it into Vercel as PAYPAL_PLAN_ID_MONTHLY):", plan.id);
