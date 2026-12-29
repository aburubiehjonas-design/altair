/**
 * DLC des produits entamés, décongelés (v0.399) et des préparations maison (v0.136) : tirées des étiquettes de traçabilité déjà prises
 * (utilisation « ouverture » ou « production » avec une DLC), sans autre saisie. Les produits dont la DLC tombe hier,
 * aujourd'hui ou demain sont listés pour être vérifiés et jetés s'ils sont encore en cuisine.
 * La durée de conservation après ouverture reste celle notée par l'équipe : aucune règle réglementaire ici (K-060).
 */
import { and, asc, between, eq, gt, inArray, isNull, lte, notExists, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { previousDay } from "@/lib/haccp/automation";
import { addDaysIso } from "@/lib/haccp/kitchen-labels";
import { openDaysOf, openOnDay } from "@/lib/services/haccp/haccp-jours-ouverts";
import { requireEstablishment } from "@/lib/services/core/scope";

const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const nextDay = (day: string) => new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

export type OpenedStatus = "depassee" | "aujourdhui" | "demain" | "fermeture";
export type OpenedProduct = {
  id: string;
  productLabel: string;
  productionName: string | null;
  usage: string;
  dlc: string;
  lotNumber: string | null;
  takenAt: Date;
  status: OpenedStatus;
};

/** Étiquettes dont la date se surveille : entamé, préparé ou décongelé ici. */
const USAGES_SUIVIS = ["ouverture", "production", "decongelation"] as const;

/** Étiquette pas encore notée « Fini » ni « Jeté » (tour 167) : plus rien à vérifier ni à utiliser une fois notée. */
function nonSorti(dbx: DB) {
  const T = schema.traceLabels,
    O = schema.traceLabelOutcomes;
  return notExists(
    dbx
      .select({ id: O.id })
      .from(O)
      .where(and(eq(O.traceLabelId, T.id), isNull(O.removedAt))),
  );
}

/** Encore en cuisine avec cette date limite : les étiquettes d'une ligne « Entamés et préparations » de l'accueil (tour 216). */
export const encoreEnCuisine = (dbx: DB, dlc: string) => {
  const T = schema.traceLabels;
  return and(eq(T.dlc, dlc), isNull(T.cancelledAt), inArray(T.usage, [...USAGES_SUIVIS]), nonSorti(dbx));
};

/** Fermeture la plus longue suivie, avant comme après : 92 jours, le maximum d'une fermeture notée (`addClosure`). */
const CLOSED_DAYS_MAX = 92;

/** Statut d'une DLC secondaire par rapport au jour (AAAA-MM-JJ). */
export function openedStatus(dlc: string, today: string): OpenedStatus | null {
  if (dlc < today) return "depassee";
  if (dlc === today) return "aujourdhui";
  if (dlc === nextDay(today)) return "demain";
  return null;
}

/** Premier jour ouvert en partant de `day` vers le passé (-1) ou l'avenir (1). Le plus souvent, c'est `day` lui-même. */
async function premierOuvert(dbx: DB, establishmentId: string, day: string, sens: -1 | 1) {
  if (await openOnDay(dbx, establishmentId, day)) return day;
  const days = Array.from({ length: CLOSED_DAYS_MAX }, (_, i) => addDaysIso(day, sens * (i + 1)));
  const open = await openDaysOf(dbx, [establishmentId], days);
  return days.find((d) => open.has(`${establishmentId}|${d}`)) ?? days.at(-1)!;
}

/** Premier jour encore rappelé : la veille, ou le dernier jour ouvert s'il est plus ancien (C01-006). */
const debutRappel = (dbx: DB, establishmentId: string, today: string) =>
  premierOuvert(dbx, establishmentId, previousDay(today), -1);

/**
 * Dernier jour annoncé : demain ; si le restaurant ferme demain, jusqu'à la veille de la réouverture (appli HACCP, tour 165).
 * Une sauce valable jusqu'au milieu des congés n'était signalée qu'au retour, périmée.
 */
async function finRappel(dbx: DB, establishmentId: string, today: string) {
  const demain = nextDay(today);
  const reprise = await premierOuvert(dbx, establishmentId, demain, 1);
  return reprise === demain ? demain : previousDay(reprise);
}

/** Le même jour pour le registre de décongélation : un produit dépassé avant lui n'est plus « à jeter » (C01-274). */
export async function expiredWatchStart(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  return debutRappel(dbx, establishmentId, parisDay(now));
}

/** Les dates limites après demain, jusqu'à `until` compris : « quels produits périment cette semaine ? » (C01-430). */
export async function openedProductsLater(
  ctx: AccessContext,
  establishmentId: string,
  until: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const T = schema.traceLabels;
  return dbx
    .select({
      id: T.id,
      productLabel: T.productLabel,
      productionName: T.productionName,
      dlc: sql<string>`${T.dlc}::text`,
    })
    .from(T)
    .where(
      and(
        eq(T.organizationId, ctx.organizationId),
        eq(T.establishmentId, establishmentId),
        isNull(T.cancelledAt),
        inArray(T.usage, [...USAGES_SUIVIS]),
        gt(T.dlc, nextDay(parisDay(now))),
        lte(T.dlc, until),
        nonSorti(dbx),
      ),
    )
    .orderBy(asc(T.dlc), asc(T.productLabel));
}

/**
 * Entamés et préparations à vérifier : DLC d'hier, d'aujourd'hui, de demain ou des jours de fermeture qui suivent, étiquette non annulée, produit ni fini ni jeté, quel
 * que soit son âge : une sauce ouverte il y a deux mois et valable deux mois est aussi à jeter (C01-109). Un produit dépassé reste rappelé jusqu'au dernier jour ouvert compris : après deux jours de fermeture, celui
 * qui a expiré le premier jour fermé est encore signalé (C01-006), alors qu'il disparaissait sans avoir été vu.
 */
export async function openedProductsWatch(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<OpenedProduct[]> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const today = parisDay(now);
  const [from, to] = await Promise.all([
    debutRappel(dbx, establishmentId, today),
    finRappel(dbx, establishmentId, today),
  ]);
  const T = schema.traceLabels;
  const rows = await dbx
    .select({
      id: T.id,
      productLabel: T.productLabel,
      productionName: T.productionName,
      usage: T.usage,
      dlc: T.dlc,
      lotNumber: T.lotNumber,
      takenAt: T.takenAt,
    })
    .from(T)
    .where(
      and(
        eq(T.organizationId, ctx.organizationId),
        eq(T.establishmentId, establishmentId),
        isNull(T.cancelledAt),
        inArray(T.usage, [...USAGES_SUIVIS]),
        between(T.dlc, from, to),
        nonSorti(dbx),
      ),
    )
    .orderBy(asc(T.dlc), asc(T.productLabel));
  return rows.flatMap((r) => {
    const status = r.dlc ? (openedStatus(r.dlc, today) ?? "fermeture") : null;
    return status
      ? [
          {
            id: r.id,
            productLabel: r.productLabel,
            productionName: r.productionName,
            usage: r.usage,
            dlc: r.dlc!,
            lotNumber: r.lotNumber,
            takenAt: r.takenAt,
            status,
          },
        ]
      : [];
  });
}

export type ClosureLoss = { establishmentId: string; names: string[]; reopens: string };

/**
 * Le dernier jour ouvert avant une fermeture : produits entamés, décongelés ou préparés dont la date tombe pendant les jours
 * fermés, pour l'accueil (C08-300). Rien les autres jours, ni pendant la fermeture. Mêmes produits que l'accueil HACCP, lus en
 * une fois pour tous les restaurants ; les jours d'ouverture ne se lisent que là où un produit attend.
 */
export async function lostToClosure(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<ClosureLoss[]> {
  assertPermission(ctx, "haccp.view");
  const ids = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!ids.length) return [];
  const today = parisDay(now),
    tomorrow = nextDay(today);
  const T = schema.traceLabels;
  const products = await dbx
    .select({ est: T.establishmentId, label: T.productLabel, made: T.productionName, dlc: T.dlc })
    .from(T)
    .where(
      and(
        eq(T.organizationId, ctx.organizationId),
        inArray(T.establishmentId, ids),
        isNull(T.cancelledAt),
        inArray(T.usage, [...USAGES_SUIVIS]),
        between(T.dlc, tomorrow, addDaysIso(today, CLOSED_DAYS_MAX)),
        nonSorti(dbx),
      ),
    )
    .orderBy(asc(T.dlc), asc(T.productLabel));
  const waiting = [...new Set(products.map((p) => p.est))];
  if (!waiting.length) return [];
  const open = await openDaysOf(dbx, waiting, [today, tomorrow]);
  const eve = waiting.filter((id) => open.has(`${id}|${today}`) && !open.has(`${id}|${tomorrow}`));
  const out = await Promise.all(
    eve.map(async (id) => {
      const reopens = await premierOuvert(dbx, id, tomorrow, 1);
      const names = products.filter((p) => p.est === id && p.dlc! < reopens).map((p) => p.made ?? p.label);
      return { establishmentId: id, names, reopens };
    }),
  );
  return out.filter((x) => x.names.length);
}
