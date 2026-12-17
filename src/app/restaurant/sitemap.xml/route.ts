import { publishedRestaurantSlugs, publicRestaurantUrl } from "@/lib/services/marketing/visibility";

export const dynamic = "force-dynamic";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Plan des pages publiques des restaurants (v0.398) : seulement celles mises en ligne, hors démonstration et test. */
export async function GET() {
  let rows: { slug: string | null; updatedAt: Date }[] = [];
  try {
    rows = await publishedRestaurantSlugs();
  } catch (e) {
    console.error("[restaurant sitemap]", e);
  }
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows
    .filter((r) => r.slug)
    .map(
      (r) =>
        `  <url><loc>${esc(publicRestaurantUrl(r.slug!))}</loc><lastmod>${r.updatedAt.toISOString().slice(0, 10)}</lastmod></url>`,
    )
    .join("\n")}\n</urlset>\n`;
  return new Response(body, {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}
