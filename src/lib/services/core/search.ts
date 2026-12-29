/**
 * Recherche globale : un seul champ pour retrouver un client, un salarié, un fournisseur, un produit, une fiche technique,
 * une réservation, une demande commerciale, un document, un ticket de caisse, une facture ou une opération Pennylane,
 * un prestataire, une panne, une fiche de poste, un avis, un groupe, une demande d'avoir, un transfert, une charge ou une
 * publication. Chaque famille n'est cherchée que si le rôle peut la
 * consulter ; tout est filtré par organisation et par établissements accessibles. Lecture seule, 6 résultats par famille ;
 * une famille demandée seule (« Voir tous ») en montre jusqu'à 100, avec les mêmes droits et les mêmes règles.
 */
import { dansLeDelai } from "@/lib/delai";
import { rechercheNettoyee } from "@/lib/search/numbers";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { dayGroup, periodGroup } from "@/lib/search/days";
import { namedPart, separateWords } from "@/lib/search/phrase";
import { gestionFamilies } from "@/lib/services/core/search-gestion";
import { securiteFamilies } from "@/lib/services/core/search-securite";
import { suiviFamilies } from "@/lib/services/core/search-suivi";
import { moreFamilies } from "@/lib/services/core/search-more";
import { logged } from "@/lib/fallback";
import {
  SEARCH_LIMIT,
  type SearchFamily,
  type SearchGroup,
  preparerRecherche,
} from "@/lib/services/core/search-commun";
import { chercherPersonnes } from "@/lib/services/core/search-personnes";
import { chercherProduits } from "@/lib/services/core/search-produits";
import { chercherClientele } from "@/lib/services/core/search-clientele";
import { chercherPieces } from "@/lib/services/core/search-pieces";
import { chercherHaccp } from "@/lib/services/core/search-haccp";

export {
  SEARCH_LIMIT,
  likePattern,
  searchFamily,
  type FoundItem,
  type SearchFamily,
  type SearchGroup,
} from "@/lib/services/core/search-commun";

type Found = { q: string; groups: SearchGroup[]; incomplete: boolean };

/**
 * Recherche de la phrase entière ; si aucune fiche ne la contient, recherche du seul nom ou de la seule date qu'elle cite
 * (« contrat Alex », « ventes du 15 décembre »), la famille citée d'abord. Mêmes droits et mêmes filtres.
 */
export async function globalSearch(
  ctx: AccessContext,
  rawQuery: string,
  today: string,
  dbx: DB = defaultDb,
  family: SearchFamily | null = null,
): Promise<Found> {
  const phrase = await searchPhrase(ctx, rawQuery, today, dbx, family);
  const found = await wordByWord(ctx, phrase, today, dbx, family);
  // « Ventes semaine dernière », « planning samedi » : la page ouverte sur la bonne période, avant les fiches.
  const can = (p: string) => hasPermission(ctx, p as Parameters<typeof hasPermission>[1]);
  const period = family ? null : periodGroup(found.q, today, can);
  // « Planning semaine 53 » : le nombre seul était cherché dans les tickets et les lots (C08-266).
  const whole = family || period ? null : periodGroup(rechercheNettoyee(rawQuery.slice(0, 200)), today, can);
  if (whole) return { ...found, groups: [whole] };
  return period ? { ...found, groups: [period, ...found.groups.filter((g) => g.key !== "jour")] } : found;
}

/** Dernier recours : « beurre crèmerie » ne donnait rien, alors que le produit et le fournisseur existent (C08-252). */
async function wordByWord(
  ctx: AccessContext,
  found: Found,
  today: string,
  dbx: DB,
  family: SearchFamily | null,
): Promise<Found> {
  if (family || found.incomplete || found.groups.some((g) => g.key !== "lots")) return found;
  const words = separateWords(found.q);
  if (!words.length) return found;
  const each = await Promise.all(words.map((w) => searchOnce(ctx, w, today, dbx, null)));
  const merged = new Map<string, SearchGroup>();
  for (const g of each.flatMap((r) => r.groups)) {
    if (g.key === "lots" || g.key === "jour") continue;
    const items = merged.get(g.key)?.items ?? [];
    const fresh = g.items.filter((x) => !items.some((y) => y.id === x.id));
    merged.set(g.key, { key: g.key, label: g.label, split: true, items: [...items, ...fresh].slice(0, SEARCH_LIMIT) });
  }
  return {
    q: found.q,
    groups: [...merged.values(), ...found.groups],
    incomplete: each.some((r) => r.incomplete),
  };
}

async function searchPhrase(
  ctx: AccessContext,
  rawQuery: string,
  today: string,
  dbx: DB,
  family: SearchFamily | null,
): Promise<Found> {
  const whole = await searchOnce(ctx, rawQuery, today, dbx, family);
  const part = whole.groups.some((g) => g.key !== "lots") || whole.incomplete ? null : namedPart(whole.q);
  if (!part) return whole;
  const named = await searchOnce(ctx, part.name, today, dbx, family, whole.q);
  if (!named.groups.length) return { ...whole, incomplete: named.incomplete };
  const rank = (g: SearchGroup) => {
    const i = part.families.findIndex((f) => f === g.key);
    return g.key === "jour" ? -1 : i < 0 ? part.families.length : i;
  };
  return { ...named, q: whole.q, groups: [...named.groups].sort((a, b) => rank(a) - rank(b)) };
}

async function searchOnce(
  ctx: AccessContext,
  rawQuery: string,
  today: string,
  dbx: DB,
  family: SearchFamily | null,
  /** Phrase entière quand seul un nom ou une date en est cherché. */
  phrase?: string,
): Promise<Found> {
  const q = rechercheNettoyee(rawQuery.slice(0, 200)).slice(0, 60).trim();
  if (q.length < 2) return { q, groups: [], incomplete: false };
  const r = await preparerRecherche(ctx, q, today, dbx, family);
  const { can, ests, montant, tasks, chercher } = r;
  chercherPersonnes(r);
  chercherProduits(r);
  chercherClientele(r);
  chercherPieces(r);
  chercherHaccp(r);

  const more = { ctx, q, montant, ests, today, dbx };
  for (const f of [...moreFamilies(more), ...gestionFamilies(more), ...suiviFamilies(more), ...securiteFamilies(more)])
    chercher(f.key, async (max) => ({ key: f.key, label: f.label, items: await f.run(max) }));

  // Une famille en panne ne cache plus les autres : la page dit que la liste est incomplète.
  const found = await Promise.all(tasks.map((t) => dansLeDelai(t).catch(logged("recherche", "error" as const))));
  // « Chercher le lot » est un raccourci : il suit les fiches réellement trouvées (« 4 883,39 » ouvre d'abord l'opération).
  const groups = found
    .filter((g): g is SearchGroup => !!g && g !== "error" && g.items.length > 0)
    .sort((a, b) => Number(a.key === "lots") - Number(b.key === "lots"));
  // Une date tapée : la journée d'abord, puis ce qui contient ce texte.
  const day = family ? null : dayGroup(q, today, (p) => can(p as Parameters<typeof can>[0]), phrase);
  return { q, groups: day ? [day, ...groups] : groups, incomplete: found.includes("error") };
}
