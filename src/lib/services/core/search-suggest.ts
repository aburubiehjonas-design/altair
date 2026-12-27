/**
 * « Vouliez-vous dire … ? » (audit 360°, chantier 08, tour 7) : quand une recherche ne trouve rien, chaque mot inconnu est
 * remplacé par le mot le plus proche parmi les noms que la personne a déjà le droit de voir (produits, fournisseurs, fiches
 * techniques, équipe, clients, équipements, annuaire, restaurants). La proposition n'est faite que si elle trouve vraiment quelque chose. Lecture seule, aucune IA.
 */
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { closestWord, gluedName } from "@/lib/search/suggest";
import { globalSearch, type SearchGroup } from "@/lib/services/core/search";
import { listEstablishments } from "@/lib/services/account/structure";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { listEmployees } from "@/lib/services/team/team-lecture";

/** Noms lus par famille : au-delà, la proposition reste possible mais sur une partie des noms. */
const NAMES_MAX = 3000;

/** « Chercher le lot « 7up » » est un raccourci offert pour tout numéro, pas une réponse (C08-244) ; une fiche trouvée sur un
 * seul des mots tapés non plus (C08-252). */
const answers = (g: SearchGroup) => g.key !== "lots" && !g.split;

/**
 * Proposition à montrer pour ces résultats : quand rien n'est trouvé, ou quand il n'y a que des pages qui ressemblent au mot.
 * « Rousel » montrait seulement une page au nom voisin, sans proposer le client Roussel (tour 53). Dans ce cas, une seule
 * lettre peut différer, et jamais la première : la page est peut-être la bonne réponse.
 */
export async function suggestionFor(
  ctx: AccessContext,
  q: string,
  today: string,
  /** Résultats montrés, sans les guides d'aide : un guide au mot voisin n'est pas une réponse. */
  groups: readonly SearchGroup[],
  dbx: DB = defaultDb,
): Promise<string | null> {
  const real = groups.filter(answers);
  if (q.length < 2 || real.some((g) => !g.weak)) return null;
  return searchSuggestion(ctx, q, today, dbx, real.length > 0);
}

export async function searchSuggestion(
  ctx: AccessContext,
  q: string,
  today: string,
  dbx: DB = defaultDb,
  strict = false,
): Promise<string | null> {
  // Une adresse e-mail ou un numéro sans lettre ne se devine pas.
  if (q.includes("@") || !/\p{L}/u.test(q)) return null;
  const { purchaseItems: P, suppliers: S, recipes: R, customers: C, equipment: E, directoryContacts: D } = schema;
  const org = ctx.organizationId;
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);
  const ests = await resolveEstablishmentScope(ctx, "all", dbx);
  const names = await Promise.all([
    can("stock.view")
      ? dbx
          .select({ name: P.name })
          .from(P)
          .where(and(eq(P.organizationId, org), isNull(P.archivedAt)))
          .limit(NAMES_MAX)
      : [],
    can("purchases.view") ? dbx.select({ name: S.name }).from(S).where(eq(S.organizationId, org)).limit(NAMES_MAX) : [],
    can("recipes.view")
      ? dbx
          .select({ name: R.name })
          .from(R)
          .where(and(eq(R.organizationId, org), isNull(R.archivedAt)))
          .limit(NAMES_MAX)
      : [],
    can("team.view")
      ? listEmployees(ctx, ests, { status: "tous" }, dbx).then((r) =>
          r.map((x) => ({ name: `${x.employee.firstName} ${x.employee.lastName || x.employee.birthName}` })),
        )
      : [],
    can("customers.view")
      ? dbx
          .select({ first: C.firstName, last: C.lastName })
          .from(C)
          .where(and(eq(C.organizationId, org), isNull(C.anonymizedAt)))
          .orderBy(desc(C.updatedAt))
          .limit(NAMES_MAX)
          .then((r) => r.map((x) => ({ name: `${x.first ?? ""} ${x.last}` })))
      : [],
    can("haccp.view") && ests.length
      ? dbx
          .select({ name: E.name })
          .from(E)
          .where(and(eq(E.organizationId, org), inArray(E.establishmentId, ests), isNull(E.archivedAt)))
          .limit(NAMES_MAX)
      : [],
    can("compliance.view") && ests.length
      ? dbx
          .select({ name: D.name, contact: D.contactName })
          .from(D)
          .where(and(eq(D.organizationId, org), inArray(D.establishmentId, ests), isNull(D.archivedAt)))
          .limit(NAMES_MAX)
          .then((r) => r.map((x) => ({ name: `${x.name} ${x.contact ?? ""}` })))
      : [],
    listEstablishments(ctx, dbx).then((r) => r.map((x) => ({ name: x.e.name }))),
  ]);
  /** La proposition n'est faite que si elle trouve vraiment quelque chose. */
  const useful = async (text: string | null) =>
    text && text !== q && (await globalSearch(ctx, text, today, dbx)).groups.some(answers) ? text : null;
  const glued = await useful(
    gluedName(
      q,
      names.flat().map((n) => n.name),
    ),
  );
  // Un mot avec des chiffres ne se corrige pas lettre par lettre : ce serait un autre numéro.
  if (glued || !/\p{L}{4}/u.test(q) || /\d/.test(q)) return glued;
  const words = [...new Set(names.flat().flatMap((n) => n.name.toLocaleLowerCase("fr-FR").match(/\p{L}{3,}/gu) ?? []))];
  const typed = q.split(/\s+/);
  return useful(typed.map((w) => closestWord(w, words, strict) ?? w).join(" "));
}
