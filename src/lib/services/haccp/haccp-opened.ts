/**
 * DLC des produits entamés, décongelés (v0.399) et des préparations maison (v0.136) : tirées des étiquettes de traçabilité déjà prises
 * (utilisation « ouverture » ou « production » avec une DLC), sans autre saisie. Les produits dont la DLC tombe hier,
 * aujourd'hui ou demain sont listés pour être vérifiés et jetés s'ils sont encore en cuisine.
 * La durée de conservation après ouverture reste celle notée par l'équipe : aucune règle réglementaire ici (K-060).
 */
import { and, asc, between, eq, inArray, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { previousDay } from "@/lib/haccp/automation";
import { openOnDay } from "@/lib/services/haccp/haccp-corrective";
import { requireEstablishment } from "@/lib/services/core/scope";

const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const nextDay = (day: string) => new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

export type OpenedStatus = "depassee" | "aujourdhui" | "demain";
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

/** Fermeture la plus longue remontée (congés compris). */
const CLOSED_LOOKBACK_DAYS = 30;

/** Statut d'une DLC secondaire par rapport au jour (AAAA-MM-JJ). */
export function openedStatus(dlc: string, today: string): OpenedStatus | null {
  if (dlc < today) return "depassee";
  if (dlc === today) return "aujourdhui";
  if (dlc === nextDay(today)) return "demain";
  return null;
}

/** Premier jour encore rappelé : la veille, ou le dernier jour ouvert s'il est plus ancien (C01-006). */
async function debutRappel(dbx: DB, establishmentId: string, today: string) {
  let from = previousDay(today);
  for (let i = 0; i < CLOSED_LOOKBACK_DAYS && !(await openOnDay(dbx, establishmentId, from)); i++)
    from = previousDay(from);
  return from;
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

/**
 * Entamés et préparations à vérifier : DLC d'hier, d'aujourd'hui ou de demain, étiquette non annulée, quel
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
  const from = await debutRappel(dbx, establishmentId, today);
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
        inArray(T.usage, ["ouverture", "production", "decongelation"]),
        between(T.dlc, from, nextDay(today)),
      ),
    )
    .orderBy(asc(T.dlc), asc(T.productLabel));
  return rows.flatMap((r) => {
    const status = r.dlc ? openedStatus(r.dlc, today) : null;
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
