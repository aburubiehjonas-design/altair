import { offerShown } from "@/lib/billing/switch";
import { FAQ, MODULES } from "@/lib/site/catalog";
import { PRICING_FAQ } from "@/lib/site/pricing-faq";
import { GUIDES, guidePath } from "@/lib/site/guides";
import { CONSEILS, conseilPath } from "@/lib/site/conseils";
import { CONTACT, PAGES } from "@/lib/site/nav";
import { shownPages } from "@/lib/site/nav-links";
import { siteUrl } from "@/lib/site/url";

/**
 * /llms.txt (v0.341) : résumé du site public pour les assistants de recherche (format llmstxt.org). Ne contient que le
 * contenu déjà public du site, généré depuis les mêmes sources que les pages.
 */
export const dynamic = "force-static";
export const revalidate = 3600;

export function GET() {
  const base = siteUrl();
  const lines = [
    "# ALTAIR",
    "",
    "> ALTAIR est un logiciel de gestion de restaurant tout-en-un : HACCP, planning, pointeuse, commandes fournisseurs, inventaires, fiches techniques, communication, finance et papiers du restaurant, sur ordinateur, tablette et téléphone. Idée originale d'un restaurateur, depuis 2021. Site en français.",
    "",
    "ALTAIR ne remplace ni la caisse ni la comptabilité, et ne fait pas la paie (il prépare un export pour le comptable).",
    "",
    "## Modules ouverts aux membres",
    ...MODULES.map((m) => `- [${m.name}](${base}/decouvrir/modules/${m.slug}): ${m.intro}`),
    "",
    "## Solutions",
    ...GUIDES.map((g) => `- [${g.label}](${base}${guidePath(g.slug)}): ${g.metaDescription}`),
    "",
    "## Conseils pratiques",
    ...CONSEILS.map((c) => `- [${c.label}](${base}${conseilPath(c.slug)}): ${c.metaDescription}`),
    "",
    "## Pages",
    ...shownPages(Object.values(PAGES)).map((p) => `- [${p.label}](${base}${p.href}): ${p.hint}`),
    `- [${CONTACT.label}](${base}${CONTACT.href}): e-mail et téléphone d'ALTAIR`,
    "",
    "## Questions fréquentes",
    ...[...(offerShown() ? PRICING_FAQ : []), ...FAQ].map((f) => `- ${f.q} ${f.a}`),
    "",
  ];
  return new Response(lines.join("\n"), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
