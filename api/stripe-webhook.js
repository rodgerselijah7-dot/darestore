// Stripe webhook: logs paid orders and releases stock held by abandoned checkouts.
// Stripe Dashboard > Developers > Webhooks > Add endpoint: https://YOUR-SITE/api/stripe-webhook
// Events: checkout.session.completed, checkout.session.expired. Env: STRIPE_WEBHOOK_SECRET.
const { verifyStripe, readRaw, readJson, hasRedis, redis, release, unpackRes, stripe, sendEmail, refOf, SITE, klaviyoEvent, klaviyoSubscribe } = require("./_lib");

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).end();
  const raw = await readRaw(req);
      let event;
    if (verifyStripe(raw, req.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET)) {
      event = JSON.parse(raw);
    } else {
      // Vercel pre-parses JSON bodies, which breaks the signature check.
      // Fall back to fetching the event straight from Stripe (authoritative).
      const body = await readJson(req);
      const id = body && body.id;
      if (!id || !String(id).startsWith("evt_")) return res.status(400).end();
      try { event = await stripe("GET", `events/${id}`); }
      catch { return res.status(400).end(); }
    }
  const s = event.data && event.data.object;
  // DARE Arcade game purchases use the same Stripe account; the arcade's own webhook handles them
  if (s && s.metadata && s.metadata.source === "dare-arcade") return res.status(200).json({ received: true, skipped: "arcade" });
  try {
    if (event.type === "checkout.session.expired" && hasRedis()) {
      // release the hold once, even if Stripe retries
      if (await redis("SET", `rel:${s.id}`, "1", "NX", "EX", 604800)) await release(unpackRes(s.metadata && s.metadata.res));
    }
    if (event.type === "checkout.session.completed") {
      const full = await stripe("GET", `checkout/sessions/${s.id}?expand[]=line_items&expand[]=line_items.data.price.product`);
      const ship = (full.collected_information && full.collected_information.shipping_details) || full.shipping_details || {};
      const cust = full.customer_details || {};
      const order = {
        ref: refOf(s.id), session: s.id, created: new Date(full.created * 1000).toISOString(), status: "paid",
        email: cust.email || "", name: ship.name || cust.name || "", phone: cust.phone || "",
        address: ship.address || null,
        items: ((full.line_items && full.line_items.data) || []).map(l => { const pr = (l.price && typeof l.price.product === "object") ? l.price.product : {}; const md = pr.metadata || {};
          return { name: l.description, qty: l.quantity, amount: l.amount_total / 100, id: md.product_id || "", size: md.size || "", image: (pr.images && pr.images[0]) || "" }; }),
        shipping: ((full.shipping_cost && full.shipping_cost.amount_total) || 0) / 100,
        total: (full.amount_total || 0) / 100, tracking: null
      };
      const firstTime = hasRedis() ? await redis("SET", `order:${order.ref}`, JSON.stringify(order), "NX") : true;
      if (firstTime) await toKlaviyo(order, full); // once per order, even if Stripe retries
      if (hasRedis() && firstTime) {
        await redis("LPUSH", "orders", order.ref);
        await sendEmail(process.env.OWNER_EMAIL, `New order ${order.ref}: $${order.total.toFixed(2)}`,
          `${order.name} (${order.email})\n\n${order.items.map(i => `${i.qty} x ${i.name}  $${i.amount.toFixed(2)}`).join("\n")}\n\nShipping: $${order.shipping.toFixed(2)}\nTotal: $${order.total.toFixed(2)}\n\nShip to:\n${fmtAddr(order)}\n\nManage: ${SITE()}/admin`);
      }
    }
    return res.status(200).json({ received: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "Webhook failed" }); // Stripe will retry
  }
};
/* Klaviyo: "Placed Order" (revenue, flows, reporting), one "Ordered Product" per line,
   and a list signup when the buyer ticked the marketing box at checkout. */
async function toKlaviyo(order, full) {
  if (!order.email) return;
  const [first, ...rest] = (order.name || "").split(" ");
  const a = order.address || {};
  const profile = { email: order.email, phone_number: order.phone || undefined, first_name: first || undefined, last_name: rest.join(" ") || undefined,
    location: a.city ? { address1: a.line1, address2: a.line2, city: a.city, region: a.state, zip: a.postal_code, country: a.country } : undefined };
  const time = order.created, site = SITE() || "https://darewear.store";
  // if Klaviyo rejects the fuller profile (e.g. a phone format it won't take), retry with the email alone
  const ev = async (name, props, opts) => (await klaviyoEvent(name, profile, props, opts)) || klaviyoEvent(name, { email: order.email }, props, opts);
  await ev("Placed Order", {
    OrderId: order.ref, ItemNames: order.items.map(i => i.name), ItemCount: order.items.reduce((n, i) => n + i.qty, 0),
    Items: order.items.map(i => ({ ProductID: i.id, ProductName: i.name, Size: i.size, Quantity: i.qty, ItemPrice: +(i.amount / i.qty).toFixed(2), RowTotal: i.amount, ImageURL: i.image, ProductURL: i.id ? `${site}/p/${i.id}` : site })),
    Shipping: order.shipping, Discount: ((full.total_details && full.total_details.amount_discount) || 0) / 100,
    DiscountCode: ((full.discounts || [])[0] || {}).promotion_code || undefined
  }, { value: order.total, uniqueId: order.ref, time });
  for (const [n, i] of order.items.entries())
    await ev("Ordered Product", { OrderId: order.ref, ProductID: i.id, ProductName: i.name, Size: i.size, Quantity: i.qty, ImageURL: i.image, ProductURL: i.id ? `${site}/p/${i.id}` : site },
      { value: i.amount, uniqueId: `${order.ref}-${n}`, time });
  // the "Email me about new drops" box in the bag (or Stripe's own consent box, if that is ever turned on)
  if ((full.metadata && full.metadata.optin === "1") || (full.consent && full.consent.promotions === "opt_in")) await klaviyoSubscribe({ email: order.email }, "Checkout");
}
function fmtAddr(o) {
  const a = o.address || {};
  return [o.name, a.line1, a.line2, [a.city, a.state, a.postal_code].filter(Boolean).join(" "), a.country].filter(Boolean).join("\n");
}
module.exports.config = { api: { bodyParser: false } };
