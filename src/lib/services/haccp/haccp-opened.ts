/**
 * DLC des produits entamés, décongelés (v0.399) et des préparations maison (v0.136) : tirées des étiquettes de traçabilité déjà prises
 * (utilisation « ouverture » ou « production » avec une DLC), sans autre saisie. Les produits dont la DLC tombe hier,
 * aujourd'hui ou demain sont listés pour être vérifiés et jetés s'ils sont encore en cuisine.
 * La durée de conservation après ouverture reste celle notée par l'équipe : aucune règle réglementaire ici (K-060).
 */
import { and, asc, between, eq, gte, inArray, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { previousDay } from "@/lib/haccp/automation";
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
  takenAt: Date;
  status: OpenedStatus;
};

/** Statut d'une DLC secondaire par rapport au jour (AAAA-MM-JJ). */
export function openedStatus(dlc: string, today: string): OpenedStatus | null {
  if (dlc < today) return "depassee";
  if (dlc === today) return "aujourdhui";
  if (dlc === nextDay(today)) return "demain";
  return null;
}

/**
 * Entamés et préparations à vérifier : DLC d'hier, d'aujourd'hui ou de demain, étiquette prise dans les 30 derniers jours
 * et non annulée. Au-delà d'un jour de dépassement, le produit n'est plus rappelé (il a été vu la veille).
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
  const T = schema.traceLabels;
  const rows = await dbx
    .select({
      id: T.id,
      productLabel: T.productLabel,
      productionName: T.productionName,
      usage: T.usage,
      dlc: T.dlc,
      takenAt: T.takenAt,
    })
    .from(T)
    .where(
      and(
        eq(T.organizationId, ctx.organizationId),
        eq(T.establishmentId, establishmentId),
        isNull(T.cancelledAt),
        inArray(T.usage, ["ouverture", "production", "decongelation"]),
        between(T.dlc, previousDay(today), nextDay(today)),
        gte(T.takenAt, new Date(now.getTime() - 30 * 86_400_000)),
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
            takenAt: r.takenAt,
            status,
          },
        ]
      : [];
  });
}
