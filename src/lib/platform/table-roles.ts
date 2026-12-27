/**
 * À quoi sert chaque table, en une phrase (C14-215). La source est le commentaire qui précède la table dans
 * `src/lib/db/schema/` ; le dictionnaire des données le reprend tel quel, Admin ALTAIR › Base de données sans ses
 * repères techniques (numéros de version, de lot, de décision).
 */

/** Première phrase du commentaire JSDoc qui précède chaque `pgTable("nom")` du schéma (src/lib/db/schema/). */
export function tableRoles(schemaSource: string): Map<string, string> {
  const roles = new Map<string, string>();
  const re = /\/\*\*((?:(?!\*\/)[\s\S])*?)\*\/\s*export const \w+ = pgTable\(\s*"(\w+)"/g;
  for (const m of schemaSource.matchAll(re)) {
    const text = m[1]!
      .split("\n")
      .map((l) => l.replace(/^\s*\*\s?/, "").trim())
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    const first = text.match(/^(.+?[.!?])(\s|$)/)?.[1] ?? text;
    roles.set(m[2]!, first.length > 220 ? `${first.slice(0, 217).trimEnd()}…` : first);
  }
  return roles;
}

/** Tables historiques sans commentaire dans le schéma. Un test impose un rôle à chaque table. */
const WITHOUT_COMMENT: Record<string, string> = {
  audit_chain_checks:
    "Contrôle du journal « qui a fait quoi » : résultat de chaque vérification, organisation par organisation.",
  sessions: "Connexions ouvertes : un compte sur un appareil.",
  users: "Comptes des personnes qui se connectent à ALTAIR.",
  companies: "Sociétés d'un client (raison sociale, SIREN).",
  establishment_group_establishments: "Établissements réunis dans un groupe.",
  establishment_group_managers: "Gérants d'un groupe d'établissements.",
  establishments: "Restaurants : un établissement par adresse.",
  membership_establishments: "Établissements ouverts à un membre de l'équipe.",
  memberships: "Rôle d'une personne chez un client.",
  organizations: "Clients d'ALTAIR : une organisation réunit ses sociétés et ses restaurants.",
  cleaning_tasks: "Tâches du plan de nettoyage.",
  lab_documents: "Documents d'une visite de laboratoire (rapport, résultats).",
  lab_visits: "Visites du laboratoire d'analyses.",
  reception_control_lines: "Produits contrôlés à une réception.",
  task_definitions: "Tâches récurrentes à faire.",
  credit_request_lines: "Lignes d'une demande d'avoir.",
  inventory_lines: "Produits comptés dans un inventaire.",
  order_template_lines: "Produits d'un modèle de commande.",
  purchase_invoice_lines: "Lignes des factures fournisseurs.",
  purchase_invoices: "Factures fournisseurs.",
  purchase_items: "Produits achetés aux fournisseurs.",
  purchase_order_lines: "Lignes des commandes fournisseurs.",
  recipe_lines: "Ingrédients des fiches techniques.",
  suppliers: "Fournisseurs du restaurant.",
  expense_entries: "Charges du restaurant.",
  pennylane_category_spreads: "Répartition d'une catégorie Pennylane.",
  sales_entries: "Ventes du restaurant.",
  sales_import_batches: "Imports de ventes.",
  ad_spend_days: "Dépenses de publicité, jour par jour.",
  group_campaign_sites: "Établissements visés par une campagne de groupe.",
  social_posts: "Publications sur les réseaux sociaux.",
  social_video_parts: "Morceaux d'une vidéo en cours d'envoi.",
  automation_rules: "Règles d'automatisation.",
  integration_connections: "Logiciels reliés par un client (caisse, comptabilité, avis).",
};

/** Repère technique : version, lot, étape, chantier, audit, demande datée, décision (« ADR-181 », « C14-020 », « HX-05 »). */
const MARK =
  /\bv0\.\d|\b[A-Z]{1,8}(-[A-Z]+)*-?\d+-?\d*\b(?!\s*mois)|\b[A-Z]{2,}(-[A-Z]{2,})+\b|\baudit\b|\b(lots?|tour|chantier) \d|étape \d|demande (du porteur|de Jonas)|^\d{1,2}\/\d{1,2}(\/\d{4})?$/i;

/** La phrase sans ses repères techniques : une parenthèse garde ce qu'elle dit d'autre. */
export function plainRole(role: string): string {
  const v = role
    .replace(/\s*\(([^()]*)\)/g, (_, inner: string) => {
      const kept = inner.split(/,\s+/).filter((p) => !MARK.test(p));
      return kept.length ? ` (${kept.join(", ")})` : "";
    })
    .replace(/^[A-Z]{1,8}\d*-\d+\s*:\s*/, "")
    .replace(/\s+depuis la v0\.\d+(\.\d+)?/g, "");
  return capital(beforeOpenQuote(v).trim());
}

/** Phrase coupée au milieu d'une citation (« Que faire à Paris ? ») : elle s'arrête avant. */
function beforeOpenQuote(v: string): string {
  const open = v.indexOf("«", v.lastIndexOf("»") + 1);
  return open < 0 ? v : v.slice(0, open).trimEnd().replace(/:$/, "");
}
const capital = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);

const SHORT = 140;
/** Une parenthèse restée ouverte après la coupe s'en va avec ce qu'elle disait. */
function closed(v: string): string {
  const open = v.lastIndexOf("(");
  return open > 0 && !v.includes(")", open) ? v.slice(0, open).trimEnd() : v;
}
/** Pour une liste : ce qu'est la table, sans l'explication qui suit le deux-points, coupée à un mot si elle reste longue. */
export function shortRole(role: string): string {
  const v = closed(role.split(/ [:;] /)[0]!).replace(/\.$/, "");
  return v.length <= SHORT ? v : `${v.slice(0, SHORT).replace(/[\s,;(]+\S*$/, "")}…`;
}

/** Rôle lisible de chaque table du schéma. */
export function plainTableRoles(schemaSource: string): Record<string, string> {
  const roles = Object.entries(WITHOUT_COMMENT);
  for (const [table, role] of tableRoles(schemaSource)) roles.push([table, plainRole(role)]);
  return Object.fromEntries(roles.sort(([a], [b]) => a.localeCompare(b)));
}
