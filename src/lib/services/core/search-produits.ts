/** Recherche générale : fournisseurs, produits et fiches techniques. */
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { contientMots, pertinence } from "@/lib/db/contient";
import { schema } from "@/lib/db/pool";
import { normalizeBarcode } from "@/lib/stock/barcode";
import { type Recherche } from "@/lib/services/core/search-commun";

/** Fournisseurs, produits et fiches techniques. */
export function chercherProduits(r: Recherche) {
  const { dbx, q, can, org, telephone, siret, chercher } = r;
  if (can("purchases.view")) {
    const s = schema.suppliers;
    chercher("fournisseurs", (max) =>
      dbx
        .select({ id: s.id, name: s.name, contact: s.contactName, archived: s.archivedAt })
        .from(s)
        .where(
          and(
            eq(s.organizationId, org),
            or(
              contientMots([s.name, s.contactName, s.email, s.orderEmail, s.city, s.siret, s.customerRef], q),
              // Fournisseurs saisis à la main : leur téléphone garde ses espaces, on compare les chiffres.
              telephone.length >= 4
                ? sql`regexp_replace(${s.phone}, '\\D', '', 'g') LIKE ${`%${telephone}%`}`
                : undefined,
              siret ? sql`regexp_replace(${s.siret}, '\\D', '', 'g') LIKE ${`${siret}%`}` : undefined,
            ),
          ),
        )
        .orderBy(sql`${s.archivedAt} is not null`, pertinence(s.name, q), asc(s.name))
        .limit(max)
        .then((rows) => ({
          key: "fournisseurs",
          label: "Fournisseurs",
          items: rows.map((x) => ({
            id: x.id,
            title: x.name,
            detail: [x.contact, x.archived ? "archivé" : ""].filter(Boolean).join(" · "),
            href: `/fournisseurs/${x.id}`,
          })),
        })),
    );
  }

  if (can("stock.view")) {
    const p = schema.purchaseItems;
    let code: string | null = null;
    try {
      code = normalizeBarcode(q);
    } catch {
      /* pas un code-barres */
    }
    chercher("produits", (max) =>
      dbx
        .select({ id: p.id, name: p.name, unit: p.unit, family: p.family })
        .from(p)
        .where(
          and(
            eq(p.organizationId, org),
            isNull(p.archivedAt),
            code ? or(contientMots([p.name], q), eq(p.barcode, code)) : contientMots([p.name], q),
          ),
        )
        .orderBy(pertinence(p.name, q), asc(p.name))
        .limit(max)
        .then((rows) => ({
          key: "produits",
          label: "Produits",
          items: rows.map((x) => ({
            id: x.id,
            title: x.name,
            detail: [x.family, `à l'unité : ${x.unit}`].filter(Boolean).join(" · "),
            href: `/stocks/produits/${x.id}`,
          })),
        })),
    );
  }

  if (can("recipes.view")) {
    const r = schema.recipes;
    chercher("fiches", (max) =>
      dbx
        .select({ id: r.id, name: r.name, course: r.course })
        .from(r)
        .where(and(eq(r.organizationId, org), isNull(r.archivedAt), contientMots([r.name], q)))
        .orderBy(pertinence(r.name, q), asc(r.name))
        .limit(max)
        .then((rows) => ({
          key: "fiches",
          label: "Fiches techniques",
          items: rows.map((x) => ({ id: x.id, title: x.name, detail: x.course, href: `/menus/${x.id}` })),
        })),
    );
  }
}
