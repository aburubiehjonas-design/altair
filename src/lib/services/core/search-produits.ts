/** Recherche générale : fournisseurs, produits et fiches techniques. */
import { and, asc, eq, inArray, isNull, like, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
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
        .select({ id: s.id, name: s.name, contact: s.contactName, city: s.city, archived: s.archivedAt })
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
            detail: [x.contact, x.city, x.archived ? "archivé" : ""].filter(Boolean).join(" · "),
            href: `/fournisseurs/${x.id}`,
          })),
        })),
    );
  }

  if (can("stock.view")) {
    const p = schema.purchaseItems,
      o = schema.supplierOffers;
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
            or(
              contientMots([p.name], q),
              code ? eq(p.barcode, code) : undefined,
              // Les derniers chiffres lus sous le code-barres (C08-248).
              /^\d{5,12}$/.test(q) ? like(p.barcode, `%${q}`) : undefined,
              // Référence du bon de livraison, ou nom du produit chez le fournisseur (C08-208).
              contientMots([p.supplierRef], q),
              inArray(
                p.id,
                dbx
                  .select({ id: o.itemId })
                  .from(o)
                  .where(
                    and(eq(o.organizationId, org), isNull(o.archivedAt), contientMots([o.supplierRef, o.label], q)),
                  ),
              ),
            ),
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
    const r = schema.recipes,
      l = schema.recipeLines,
      i = schema.purchaseItems,
      base = alias(schema.recipes, "preparation");
    // « Saumon » : aussi les plats qui en contiennent, sous un autre nom (C08-209).
    const using = dbx
      .select({ id: l.recipeId })
      .from(l)
      .leftJoin(i, eq(i.id, l.itemId))
      .leftJoin(base, eq(base.id, l.subRecipeId))
      .where(and(eq(l.organizationId, org), or(contientMots([i.name], q), contientMots([base.name], q))));
    const found = sql`(select min(coalesce(${i.name}, ${base.name})) from ${l}
      left join ${i} on ${eq(i.id, l.itemId)} left join ${schema.recipes} as preparation on ${eq(base.id, l.subRecipeId)}
      where ${and(eq(l.recipeId, r.id), eq(l.organizationId, org), or(contientMots([i.name], q), contientMots([base.name], q)))})`;
    // Enveloppée : Drizzle retire le nom des tables des colonnes posées directement dans un champ lu.
    const ingredient = sql<string | null>`${found}`;
    const named = sql`coalesce(${contientMots([r.name], q)}, false)`;
    chercher("fiches", (max) =>
      dbx
        .select({ id: r.id, name: r.name, course: r.course, named: sql<boolean>`${named}`, ingredient })
        .from(r)
        .where(and(eq(r.organizationId, org), isNull(r.archivedAt), or(named, inArray(r.id, using))))
        .orderBy(sql`not ${named}`, pertinence(r.name, q), asc(r.name))
        .limit(max)
        .then((rows) => ({
          key: "fiches",
          label: "Fiches techniques",
          items: rows.map((x) => ({
            id: x.id,
            title: x.name,
            detail: [x.course, !x.named && x.ingredient && `avec ${x.ingredient}`].filter(Boolean).join(" · "),
            href: `/menus/${x.id}`,
          })),
        })),
    );
  }
}
