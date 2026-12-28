/**
 * Notifications de livraison (lot 3 de l'audit Achats, A-19).
 *
 * Passe du planificateur, à partir de 7 h (Paris) :
 *  - « livraison attendue aujourd'hui » : une notification par établissement qui regroupe les commandes envoyées ou confirmées
 *    dont la livraison est prévue aujourd'hui ;
 *  - « livraison en retard » : le lendemain de la date prévue (et jusqu'à 3 jours après), une notification par établissement
 *    pour les commandes toujours pas reçues.
 * Une seule fois par commande et par type (`purchase_orders.delivery_due_alert_at` / `delivery_late_alert_at`). Aux personnes
 * qui gèrent les achats de l'établissement (cloche et téléphone selon leurs préférences « Achats »). Jamais pour une
 * organisation de démonstration. Aucun rappel de commande (Jonas, 15/12/2026) : seulement ce qui arrive ou n'est pas arrivé.
 */
import { pushTo } from "@/lib/cache/memo";
import { aLieu } from "@/lib/format/lieu";
import { pluriel } from "@/lib/format/pluriel";
import { and, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { chacun } from "@/lib/ops/chacun";
import { organisationOuverte } from "@/lib/services/core/access";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, membersWith, mustReach } from "@/lib/services/core/notification-commun";
import { parisDate, parisHHMM } from "@/lib/team/clock";

const O = schema.purchaseOrders;
export const DELIVERY_ALERT_FROM = "07:00";
const LATE_WINDOW_DAYS = 3;

const shiftDay = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const frDay = (day: string) => day.split("-").reverse().slice(0, 2).join("/");

/** Texte d'une notification groupée (pur, testé). */
export function deliveryMessage(
  kind: "du_jour" | "en_retard",
  establishment: string,
  orders: { supplier: string; expectedDate: string }[],
): { title: string; body: string } {
  const names = [...new Set(orders.map((o) => o.supplier))];
  const list = names.slice(0, 4).join(", ") + (names.length > 4 ? ` et ${pluriel(names.length - 4, "autre")}` : "");
  // La date plutôt que « aujourd'hui » : lue le lendemain, l'alerte annonçait une livraison passée (C16-318).
  const day = frDay(orders[0]?.expectedDate ?? "");
  if (kind === "du_jour")
    return {
      title:
        orders.length === 1
          ? `Livraison attendue le ${day} ${aLieu(establishment)} : ${names[0]}`
          : `${orders.length} livraisons attendues le ${day} ${aLieu(establishment)}`,
      body: `${list}. Pensez à contrôler la réception (quantités, températures, bon de livraison).`,
    };
  return {
    title:
      orders.length === 1
        ? `Livraison en retard ${aLieu(establishment)} : ${names[0]}`
        : `${orders.length} livraisons en retard ${aLieu(establishment)}`,
    body:
      orders
        .slice(0, 4)
        .map((o) => `${o.supplier} (prévue le ${frDay(o.expectedDate)})`)
        .join(" · ") + (orders.length > 4 ? ` et ${pluriel(orders.length - 4, "autre")}` : ""),
  };
}

export async function runDeliveryAlerts(
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ due: number; late: number }> {
  if (parisHHMM(now) < DELIVERY_ALERT_FROM) return { due: 0, late: 0 };
  const today = parisDate(now);
  const rows = await dbx
    .select({
      id: O.id,
      org: O.organizationId,
      est: O.establishmentId,
      estName: schema.establishments.name,
      supplier: schema.suppliers.name,
      expectedDate: O.expectedDate,
      dueAlert: O.deliveryDueAlertAt,
      lateAlert: O.deliveryLateAlertAt,
    })
    .from(O)
    .innerJoin(schema.organizations, eq(schema.organizations.id, O.organizationId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, O.establishmentId))
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, O.supplierId))
    .where(
      and(
        eq(schema.organizations.isDemo, false),
        // Société suspendue (C16-126) : rien ne part, la livraison n'est donc pas notée comme annoncée.
        organisationOuverte(O.organizationId),
        inArray(O.status, ["sent", "confirmed"]),
        gte(O.expectedDate, shiftDay(today, -LATE_WINDOW_DAYS)),
        lt(O.expectedDate, shiftDay(today, 1)),
      ),
    );
  const due = rows.filter((r) => r.expectedDate === today && !r.dueAlert);
  const late = rows.filter((r) => r.expectedDate < today && !r.lateAlert);
  const suite = chacun("livraisons achats");
  let nDue = 0,
    nLate = 0;
  for (const [kind, list] of [
    ["du_jour", due],
    ["en_retard", late],
  ] as const) {
    const groups = new Map<string, typeof list>();
    for (const r of list) pushTo(groups, `${r.org}|${r.est}`, r);
    for (const g of groups.values()) {
      const first = g[0]!;
      await suite.essayer(`établissement ${first.est}`, async () => {
        const ids = g.map((r) => r.id);
        // Réservation des commandes avant l'envoi : deux passes simultanées ne préviennent qu'une fois. Même
        // transaction que l'alerte : une coupure entre les deux ne la perd plus. Personne n'a été prévenu : rien n'est écrit,
        // les livraisons restent à annoncer (C16-192) sans une ligne d'historique à chaque passe (C16-208).
        const col = kind === "du_jour" ? O.deliveryDueAlertAt : O.deliveryLateAlertAt;
        let n = 0;
        const told = await ifSomeoneTold(dbx, async (tx) => {
          const claimed = await tx
            .update(O)
            .set(kind === "du_jour" ? { deliveryDueAlertAt: now } : { deliveryLateAlertAt: now })
            .where(and(inArray(O.id, ids), isNull(col)))
            .returning({ id: O.id });
          const mine = g.filter((r) => claimed.some((c) => c.id === r.id));
          if (!mine.length) return false;
          const users = await membersWith(tx, first.org, "purchases.manage", first.est);
          const m = deliveryMessage(kind, first.estName, mine);
          const r = await dispatchNotification(tx, first.org, users, {
            category: "achats",
            kind: kind === "du_jour" ? "livraison_du_jour" : "livraison_en_retard",
            title: m.title,
            body: m.body,
            establishmentId: first.est,
            href: mine.length === 1 ? `/achats/commandes/${mine[0]!.id}` : `/achats/receptions`,
          });
          mustReach(r);
          n = mine.length;
          return true;
        });
        if (!told) return;
        if (kind === "du_jour") nDue += n;
        else nLate += n;
      });
    }
  }
  suite.conclure();
  return { due: nDue, late: nLate };
}
