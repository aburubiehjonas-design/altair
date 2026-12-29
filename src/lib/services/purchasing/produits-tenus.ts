import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Tient les fiches de ces produits jusqu'à la fin du geste, avant toute ligne qui en dépend (offre, commande, comptage) et toujours
 * dans le même ordre (C12-365) : le passage en litres et l'import d'une mercuriale prennent le produit d'abord, puis ses offres et
 * ses lignes. Dans l'ordre inverse, deux personnes se bloquaient et l'une recevait « Erreur technique ». Rend l'unité du moment :
 * elle ne change plus tant que le geste n'est pas fini.
 *
 * `modifier` : le geste écrit aussi sur la fiche du produit. Sinon les saisies de plusieurs personnes ne s'attendent pas.
 */
export async function tenirProduitsUnchecked(
  tx: Tx,
  organizationId: string,
  ids: readonly (string | null)[],
  modifier = false,
): Promise<Map<string, string>> {
  const I = schema.purchaseItems;
  const list = [...new Set(ids)].filter((x): x is string => !!x);
  if (!list.length) return new Map();
  const rows = await tx
    .select({ id: I.id, unit: I.unit })
    .from(I)
    .where(and(eq(I.organizationId, organizationId), inArray(I.id, list)))
    .orderBy(asc(I.id))
    .for(modifier ? "no key update" : "key share");
  return new Map(rows.map((r) => [r.id, r.unit]));
}

/**
 * Tient la fiche du fournisseur jusqu'à la fin du geste, avant les produits (C12-371) : la suppression d'un fournisseur prend sa
 * fiche d'abord. Faux s'il vient d'être supprimé : le prix ou la commande s'enregistrait sur une fiche disparue, ou la personne
 * recevait « Erreur technique ». Deux saisies chez le même fournisseur ne s'attendent pas.
 *
 * `retire` : un fournisseur retiré des listes, gardé pour ses pièces passées, convient aussi (facture reçue après coup).
 */
export async function tenirFournisseurUnchecked(
  tx: Tx,
  organizationId: string,
  id: string,
  retire = false,
): Promise<boolean> {
  const S = schema.suppliers;
  const [s] = await tx
    .select({ id: S.id })
    .from(S)
    .where(and(eq(S.organizationId, organizationId), eq(S.id, id), retire ? undefined : isNull(S.deletedAt)))
    .for("key share");
  return !!s;
}
