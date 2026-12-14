// sitemap.xml for Google. lastmod is the last time the catalog was edited from the admin page
// (or, before any edit, the date the site's code last changed), so Google knows when to recrawl.
const { getCatalog, hasRedis, redis } = require("./_lib");
const CONTENT_DATE = "2026-12-14"; // update when the help/about pages' text changes
module.exports = async (req, res) => {
  const catalog = await getCatalog();
  const o = (process.env.SITE_URL || "https://darewear.store").replace(/\/$/, "");
  let updated = null;
  if (hasRedis()) updated = await redis("GET", "catalog:updated").catch(() => null);
  const catDate = (updated || CONTENT_DATE).slice(0, 10) > CONTENT_DATE ? (updated || "").slice(0, 10) : CONTENT_DATE;
  const sets = {};
  for (const p of catalog) if (p.set) { const k = `${p.set}-${p.colorName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`; sets[k] = (sets[k] || 0) + 1; }
  const cats = [...new Set(catalog.map(p => p.category))].filter(c => ["tops", "hoodies", "bottoms", "accessories"].includes(c));
  const urls = [
    ["/", catDate], ["/about", CONTENT_DATE],
    ...cats.map(c => [`/shop/${c}`, catDate]),
    ...["shipping", "returns", "size", "faq", "contact", "privacy", "terms"].map(k => [`/info/${k}`, CONTENT_DATE]),
    ...Object.keys(sets).filter(k => sets[k] >= 2).map(k => [`/set/${k}`, catDate]),
    ...catalog.map(p => [`/p/${encodeURIComponent(p.id)}`, catDate])
  ];
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=3600");
  res.status(200).send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([u, d]) => `  <url><loc>${o}${u}</loc><lastmod>${d}</lastmod></url>`).join("\n")}\n</urlset>`);
};
