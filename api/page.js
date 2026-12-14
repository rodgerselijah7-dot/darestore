// Serves app.html (the storefront) with the right title, description, share image and structured data for each URL,
// so products show up properly in Google and in link previews (iMessage, Instagram, X).
// It also puts the page's real content (product name, price, description, photos, links) into the HTML itself,
// so Google can read and index every page without running the storefront's JavaScript. The storefront
// replaces that content with its interactive version as soon as it loads.
const fs = require("fs");
const path = require("path");
const { getCatalog, SALE } = require("./_lib");
let TEMPLATE, INFO_HTML;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const INFO = { shipping: "Shipping", returns: "Returns & exchanges", size: "Size guide", faq: "FAQ", contact: "Contact", privacy: "Privacy", terms: "Terms" };
const INFO_DESC = {
  shipping: "DARE shipping: orders pack in 2 to 4 business days. Standard and Express shipping to all 50 US states, free standard shipping over $100.",
  returns: "DARE returns and exchanges: unworn pieces with tags can be returned or exchanged within 14 days of delivery.",
  size: "DARE size guide: garment measurements in inches for tees, hoodies, crewnecks and pants.",
  faq: "DARE FAQ: order status, restocks, changing an order, payment options, sales tax and texts.",
  contact: "Contact DARE for order questions, wholesale and collaborations. We reply within 2 business days.",
  privacy: "How DARE collects, uses and protects your information.",
  terms: "Terms for using the DARE site and placing an order."
};
const CATS = { tops: "Tops", hoodies: "Hoodies", bottoms: "Bottoms", accessories: "Accessories" };
const CAT_TITLE = { tops: "Graphic Tees, Tanks & Tops", hoodies: "Hoodies, Crewnecks & Jackets", bottoms: "Shorts, Joggers & Bottoms", accessories: "Beanies, Ski Masks & Accessories" };
const INFO_TITLE = { shipping: "Shipping Info: Free US Shipping Over $100", returns: "Returns & Exchanges: 14-Day Returns", size: "Size Guide: Tees, Hoodies & Pants Measurements", faq: "FAQ: Orders, Restocks, Payments & Shipping", contact: "Contact Us: Orders, Wholesale & Collabs", privacy: "Privacy Policy: How We Use Your Information", terms: "Terms of Service: Orders, SMS & Returns" };
const CAT_DESC = {
  tops: "Shop DARE tops: graphic tees, tanks and sets. Small-run streetwear from Fort Worth, Texas.",
  hoodies: "Shop DARE hoodies, crewnecks and jackets. Small-run streetwear from Fort Worth, Texas.",
  bottoms: "Shop DARE bottoms: shorts, joggers, skirts and denim. Small-run streetwear from Fort Worth, Texas.",
  accessories: "Shop DARE accessories: beanies, ski masks and more. Small-run pieces from Fort Worth, Texas."
};
const SITE_DESC = "DARE — Desired Ambitions Requires Execution. Clothing for people who act on what they want.";
// Fit a description into Google's 150-160 character snippet: trim long text at a word, add useful facts to short text.
function fitDesc(main, extras = []) {
  let d = String(main).trim();
  if (d.length > 158) { d = d.slice(0, 155).replace(/\s+\S*$/, "").replace(/[,;:.\s]+$/, "") + "…"; return d; }
  for (const x of extras) if ((d + " " + x).length <= 160) d += " " + x;
  return d;
}
const TAIL = ["Free US shipping over $100.", "Small-run streetwear from Fort Worth, Texas.", "Returns within 14 days."];
const money = n => "$" + (Math.round(n * 100) / 100).toFixed(n % 1 ? 2 : 0);
const isOut = p => p.soldOut || (p.stock && p.sizes.every(s => !p.stock[s]));
const setKey = p => p.set ? `${p.set}-${p.colorName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}` : null;
const setName = s => s.charAt(0).toUpperCase() + s.slice(1) + " Set";

// The help pages' text lives in app.html (INFO). Read it from there so the two never drift apart.
function infoHtml() {
  if (INFO_HTML !== undefined) return INFO_HTML;
  INFO_HTML = null;
  try {
    const cfg = TEMPLATE.match(/const CONFIG = (\{[\s\S]*?\n\});/)[1];
    const info = TEMPLATE.match(/const INFO = (\{[\s\S]*?\n\});\n/)[1];
    INFO_HTML = new Function("money", `const CONFIG = ${cfg}; return ${info};`)(money);
  } catch (e) { console.error("info pages: could not read INFO from app.html", e); }
  return INFO_HTML;
}
const ABOUT_HTML = `<section class="narrow"><h1>About</h1>
<h2>The name</h2><p><strong>D.A.R.E.</strong> stands for Desired Ambitions Requires Execution: wanting something isn't enough without acting on it.</p>
<h2>The philosophy</h2><p>Wanting something isn't enough. DARE is built for the follow-through: the plan, the discipline, the work most people skip. Clothing for people who finish what they start.</p>
<h2>The roots</h2><p>DARE started in Fort Worth, Texas. Local roots, made to travel further than that.</p>
<h2>The collection</h2><p>Every piece is made in a small run. When it's gone, it's usually gone.</p></section>`;

const card = p => `<a class="work" href="/p/${encodeURIComponent(p.id)}"><div class="plinth">${p.image ? `<img class="photo" src="${esc(p.image)}" alt="${esc(p.name)}, ${esc(p.colorName)}" loading="lazy">` : ""}</div>
<div class="label"><div class="t">${esc(p.name)}</div><div class="m">${esc(p.colorName)}</div><div class="p">${isOut(p) ? "Sold out" : (p.was > p.price ? `<s>${money(p.was)}</s>` : "") + money(p.price)}</div></div></a>`;
const catNav = cur => `<div class="filters-scroll"><nav class="filters" aria-label="Categories"><a href="/" aria-current="${!cur}">All</a>${Object.entries(CATS).map(([k, v]) => `<a href="/shop/${k}" aria-current="${k === cur}">${v}</a>`).join("")}</nav></div>`;
const grid = (list, cur, h1) => `<section class="room" aria-label="Shop">${h1 ? `<h1 class="sr">${esc(h1)}</h1>` : ""}<div class="room-head">${catNav(cur)}</div>
<div class="wall">${list.map(card).join("")}</div></section>`;

module.exports = async (req, res) => {
  const catalog = await getCatalog({ sale: true });
  const find = id => catalog.find(p => p.id === id);
  TEMPLATE = TEMPLATE || fs.readFileSync(path.join(process.cwd(), "app.html"), "utf8");
  // Always point Google at the main domain, even when the page is reached through another address.
  const origin = (process.env.SITE_URL || "https://darewear.store").replace(/\/$/, "");
  const { r, id } = req.query || {};
  let title = "DARE", desc = SITE_DESC;
  let image = `${origin}/images/og.png?v=2`, url = origin + "/", status = 200, type = "website", body = "";
  const ld = [];
  const crumbs = list => ({ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: list.map(([name, u], i) => ({ "@type": "ListItem", position: i + 1, name, item: origin + u })) });

  if (r === "p") {
    const p = find(id);
    url = `${origin}/p/${encodeURIComponent(id || "")}`;
    if (!p) { status = 404; title = "Page not found | DARE"; }
    else {
      const out = isOut(p);
      title = `${p.name}, ${p.colorName} | DARE Streetwear`; desc = fitDesc(`${p.description} ${p.colorName}, $${p.price}.`, TAIL);
      if (p.image) image = new URL(p.image, origin).href;
      const images = [p.image, p.imageBack, ...(p.gallery || [])].filter(Boolean).map(s => new URL(s, origin).href);
      type = "product";
      ld.push({ "@context": "https://schema.org", "@type": "Product", name: `${p.name}, ${p.colorName}`, description: p.description, image: images.length ? images : [image], sku: p.id, brand: { "@type": "Brand", name: "DARE" }, color: p.colorName, category: CATS[p.category] || undefined,
        offers: { "@type": "Offer", url, priceCurrency: "USD", price: p.price.toFixed(2), availability: `https://schema.org/${out ? "OutOfStock" : "InStock"}`, itemCondition: "https://schema.org/NewCondition",
          seller: { "@type": "Organization", name: "DARE" },
          shippingDetails: {
            "@type": "OfferShippingDetails",
            shippingRate: { "@type": "MonetaryAmount", value: p.price >= 100 ? "0.00" : "6.00", currency: "USD" },
            shippingDestination: { "@type": "DefinedRegion", addressCountry: "US" },
            deliveryTime: { "@type": "ShippingDeliveryTime",
              handlingTime: { "@type": "QuantitativeValue", minValue: 2, maxValue: 4, unitCode: "DAY" },
              transitTime: { "@type": "QuantitativeValue", minValue: 5, maxValue: 7, unitCode: "DAY" } } },
          hasMerchantReturnPolicy: { "@type": "MerchantReturnPolicy", applicableCountry: "US", returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow", merchantReturnDays: 14,
            returnMethod: "https://schema.org/ReturnByMail", returnFees: "https://schema.org/ReturnShippingFees", returnShippingFeesAmount: { "@type": "MonetaryAmount", value: "7.00", currency: "USD" } } } });
      ld.push(crumbs([["Shop", "/"], [CATS[p.category] || "Shop", CATS[p.category] ? `/shop/${p.category}` : "/"], [p.name, `/p/${p.id}`]]));
      const mates = p.set ? catalog.filter(x => x !== p && setKey(x) === setKey(p)) : [];
      const more = catalog.filter(x => x !== p && x.category === p.category && !mates.includes(x)).slice(0, 6);
      body = `<div class="piece"><div class="views">${images.map((src, i) => `<div class="plinth"><img class="photo" src="${esc(src)}" alt="${esc(p.name)}, ${esc(p.colorName)}${i ? ", view " + (i + 1) : ""}"></div>`).join("")}</div>
<div class="placard"><nav class="small" aria-label="Breadcrumb"><a href="/">Shop</a> / <a href="/shop/${p.category}">${esc(CATS[p.category] || "Shop")}</a></nav>
<h1>${esc(p.name)}</h1><dl class="facts"><dt>Colour</dt><dd>${esc(p.colorName)}</dd>${p.details && p.details[0] ? `<dt>Material</dt><dd>${esc(p.details[0])}</dd>` : ""}</dl>
<p class="price">${out ? "Sold out" : (p.was > p.price ? `<s>${money(p.was)}</s>` : "") + money(p.price)}</p>
<p>Sizes: ${p.sizes.map(esc).join(", ")}. <a href="/info/size">Size guide</a></p>
<div class="about"><p>${esc(p.description)}</p></div>
${p.details && p.details.length > 1 ? `<ul>${p.details.slice(1).map(d => `<li>${esc(d)}</li>`).join("")}</ul>` : ""}
<p class="small">Free standard shipping over $100. Ships in 2 to 4 business days. <a href="/info/shipping">Shipping</a> · <a href="/info/returns">Returns within 14 days</a></p></div></div>
${mates.length ? `<section class="others"><h2>Complete the ${esc(setName(p.set))}</h2><div class="wall">${mates.map(card).join("")}<a class="textlink" href="/set/${setKey(p)}">Shop the matching set</a></div></section>` : ""}
${more.length ? `<section class="others"><h2>More pieces</h2><div class="wall">${more.map(card).join("")}</div></section>` : ""}`;
    }
  } else if (r === "set") {
    const ps = catalog.filter(p => p.set && setKey(p) === id);
    url = `${origin}/set/${encodeURIComponent(id || "")}`;
    if (ps.length < 2) { status = 404; title = "Page not found | DARE"; }
    else {
      const name = setName(ps[0].set);
      title = `${name}, ${ps[0].colorName}: Matching Set | DARE Streetwear`;
      desc = fitDesc(`Matching ${name.toLowerCase()} in ${ps[0].colorName}: ${ps.map(p => p.name).join(" + ")}, $${ps.reduce((a, p) => a + (p.setPrice ?? p.price), 0)} together.`, TAIL);
      if (ps[0].image) image = new URL(ps[0].image, origin).href;
      ld.push(crumbs([["Shop", "/"], [`${name}, ${ps[0].colorName}`, `/set/${id}`]]));
      body = `<section class="room"><h1>${esc(name)}, ${esc(ps[0].colorName)}</h1><p>${esc(desc)}</p><div class="wall">${ps.map(card).join("")}</div></section>`;
    }
  } else if (r === "shop") {
    title = CATS[id] ? `${CAT_TITLE[id]} | DARE Streetwear` : "Shop | DARE"; url = `${origin}/shop/${encodeURIComponent(id || "")}`;
    if (!CATS[id]) status = 404;
    else {
      desc = fitDesc(CAT_DESC[id], TAIL);
      ld.push(crumbs([["Shop", "/"], [CATS[id], `/shop/${id}`]]));
      body = grid(catalog.filter(p => p.category === id), id, `${CATS[id]}`);
    }
  } else if (r === "info") {
    title = INFO[id] ? `${INFO_TITLE[id]} | DARE` : "Info | DARE"; url = `${origin}/info/${encodeURIComponent(id || "")}`;
    if (!INFO[id]) status = 404;
    else {
      desc = fitDesc(INFO_DESC[id], ["Questions? Email darewareusa@gmail.com.", ...TAIL]);
      const pageType = id === "contact" ? "ContactPage" : id === "faq" ? "FAQPage" : "WebPage";
      if (pageType === "FAQPage" && infoHtml() && infoHtml().faq) {
        const qa = [...infoHtml().faq[1].matchAll(/<h2>([\s\S]*?)<\/h2>\s*<p>([\s\S]*?)<\/p>/g)].map(m => ({ "@type": "Question", name: m[1].replace(/<[^>]+>/g, "").trim(), acceptedAnswer: { "@type": "Answer", text: m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() } }));
        ld.push({ "@context": "https://schema.org", "@type": "FAQPage", url, mainEntity: qa });
      } else ld.push({ "@context": "https://schema.org", "@type": pageType, name: INFO_TITLE[id], url, description: desc, publisher: { "@type": "Organization", name: "DARE", url: origin + "/" } });
      const pages = infoHtml();
      body = `<div class="info"><nav class="side" aria-label="Help">${Object.entries(INFO).map(([k, v]) => `<a href="/info/${k}"${k === id ? ' aria-current="page"' : ""}>${esc(v)}</a>`).join("")}</nav><article class="prose"><h1>${esc(INFO[id])}</h1>${pages && pages[id] ? pages[id][1].replace(/href="#\//g, 'href="/') : ""}</article></div>`;
    }
  }
  else if (r === "about") {
    title = "About DARE: Desired Ambitions Requires Execution"; url = `${origin}/about`; body = ABOUT_HTML;
    desc = fitDesc("DARE stands for Desired Ambitions Requires Execution: clothing for people who finish what they start.", ["Small-run streetwear from Fort Worth, Texas.", "Every piece is made in a small run."]);
    ld.push({ "@context": "https://schema.org", "@type": "AboutPage", name: title, url, description: desc, about: { "@type": "Organization", name: "DARE", alternateName: "Desired Ambitions Requires Execution", url: origin + "/", foundingLocation: "Fort Worth, Texas" } });
  }
  else if (r === "order") { title = "Order status | DARE"; url = `${origin}/order`; }
  else if (r === "success") { title = "Order confirmed | DARE"; url = `${origin}/success`; }
  else { // home
    title = "DARE | Desired Ambitions Requires Execution | Streetwear";
    desc = fitDesc(SITE_DESC, ["Small-run streetwear from Fort Worth, Texas.", "Free US shipping over $100."]);
    ld.push({ "@context": "https://schema.org", "@type": "WebSite", name: "DARE", url: origin + "/" });
    ld.push({ "@context": "https://schema.org", "@type": "Organization", name: "DARE", alternateName: "Desired Ambitions Requires Execution", url: origin + "/", logo: `${origin}/images/icon-512.png`, email: "darewareusa@gmail.com" });
    body = grid(catalog, null, "DARE — Desired Ambitions Requires Execution. Shop the collection.");
  }

  const meta = `<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="DARE">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(image)}">
<meta name="twitter:card" content="summary_large_image">${r === "success" || r === "order" || status === 404 ? '\n<meta name="robots" content="noindex">' : ""}${ld.map(o => `\n<script type="application/ld+json">${JSON.stringify(o).replace(/</g, "\\u003c")}</script>`).join("")}`;
  // the live product list, so the storefront doesn't need a second request (and shows admin edits)
  const data = `\n<script>window.__CATALOG__=${JSON.stringify(catalog).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")}${Date.now() < Date.parse(SALE.end) ? `;window.__SALE__=${JSON.stringify({ name: SALE.name, percent: SALE.percent, start: SALE.start, end: SALE.end })}` : ""}</script>`;
  let html = TEMPLATE.replace(/<!--META-->[\s\S]*?<!--\/META-->/, () => `<!--META-->${meta}${data}<!--/META-->`);
  // Header and footer links: real URLs instead of #/ ones, so crawlers can follow them. Only the plain
  // HTML before the storefront script is touched; the script converts its own links when it runs.
  const b = html.indexOf("<body"), s = html.indexOf("<script", b);
  if (b > 0 && s > b) html = html.slice(0, b) + html.slice(b, s).replace(/href="#\/([^"]*)"/g, (m, p) => `href="/${p}"`) + html.slice(s);
  // The page's own content, readable without JavaScript. The storefront swaps in its interactive version on load.
  if (body) html = html.replace('<main id="main" tabindex="-1"></main>', () => `<main id="main" tabindex="-1">${body}</main>`);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=600");
  res.status(status).send(html);
};
