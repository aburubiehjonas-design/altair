/**
 * Appareil arrêté parce que la personne qui l'avait ajouté a perdu ce droit : les responsables l'apprennent (C07-241) et le
 * remettent en service d'un geste, sans aller taper un code sur l'appareil (C07-242). L'arrêt lui-même reste immédiat : le
 * téléphone emporté par un salarié parti ne doit plus s'ouvrir.
 */
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import {
  listTablets,
  loadOwned,
  pairedBy,
  stillManages,
  TABLET_DEVICES_PAGE,
  TABLET_MANAGE_PERMISSION,
  TabletError,
  type TabletMode,
} from "@/lib/services/account/tablets";
import { loadAccessContext } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** Appareils de cette personne qui s'ouvrent encore, avec ses droits de maintenant. */
async function enService(tx: DB, organizationId: string, userId: string) {
  const devices = await pairedBy({ organizationId }, userId, tx);
  if (!devices.length) return [];
  const creator = await loadAccessContext(userId, organizationId, tx);
  return devices.filter((d) => stillManages(creator, d));
}

/**
 * À appeler avant de changer ou de retirer un accès ; la fonction rendue s'appelle après, dans la même transaction. Chaque
 * appareil que ce changement arrête est annoncé à ceux qui gèrent les appareils de ce module dans ce restaurant.
 */
export async function surveillerAppareils(
  executor: Tx | DB,
  organizationId: string,
  userId: string,
): Promise<() => Promise<void>> {
  const tx = executor as DB;
  const avant = await enService(tx, organizationId, userId);
  return async () => {
    if (!avant.length) return;
    const restent = new Set((await enService(tx, organizationId, userId)).map((d) => d.id));
    const arretes = avant.filter((d) => !restent.has(d.id));
    const page = (d: (typeof avant)[number]) => `${d.mode} ${d.establishmentId}`;
    for (const cle of new Set(arretes.map(page))) {
      const groupe = arretes.filter((d) => page(d) === cle);
      const mode = groupe[0]!.mode as TabletMode,
        est = groupe[0]!.establishmentId;
      const plusieurs = groupe.length > 1;
      await dispatchNotification(
        tx,
        organizationId,
        await membersWith(tx, organizationId, TABLET_MANAGE_PERMISSION[mode], est, userId),
        {
          category: "securite",
          kind: "appareil_arrete",
          title:
            `${plusieurs ? "Appareils arrêtés" : "Appareil arrêté"} : ${groupe.map((d) => d.name).join(", ")}`.slice(
              0,
              200,
            ),
          body: `La personne qui ${plusieurs ? "les" : "l'"}avait ajouté${plusieurs ? "s" : ""} n'a plus cet accès. S'${plusieurs ? "ils sont" : "il est"} toujours au restaurant, touchez « Remettre en service ».`,
          href: `${TABLET_DEVICES_PAGE[mode]}?e=${est}`,
          establishmentId: est,
        },
      );
    }
  };
}

/** Appareil repris, retiré ou relié par un nouveau code : l'alerte s'éteint quand plus aucun n'est arrêté sur cette page. */
export async function reglerAppareilsArretes(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<void> {
  const d = await loadOwned(ctx, id, dbx);
  assertPermission(ctx, TABLET_MANAGE_PERMISSION[d.mode as TabletMode]);
  const encore = (await listTablets(ctx, new Date(), dbx)).some(
    (t) => t.stopped && t.mode === d.mode && t.establishmentId === d.establishmentId,
  );
  if (encore) return;
  await settleNotifications(dbx, ctx.organizationId, {
    kinds: ["appareil_arrete"],
    href: `${TABLET_DEVICES_PAGE[d.mode as TabletMode]}?e=${d.establishmentId}`,
  });
}

/** Remet en service un appareil arrêté, au nom de l'appelant : l'appareil garde sa liaison, aucun code à taper. */
export async function resumeTablet(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<void> {
  const d = await loadOwned(ctx, id, dbx);
  assertPermission(ctx, TABLET_MANAGE_PERMISSION[d.mode as TabletMode]);
  const T = schema.tabletDevices;
  await dbx.transaction(async (tx) => {
    // Déjà repris par un collègue, ou toujours en service : il ne change pas de nom.
    if (stillManages(await loadAccessContext(d.createdBy, ctx.organizationId, tx as unknown as DB), d)) return;
    const [ok] = await tx
      .update(T)
      .set({ createdBy: ctx.userId })
      .where(and(eq(T.id, d.id), eq(T.createdBy, d.createdBy), isNotNull(T.tokenHash), isNull(T.revokedAt)))
      .returning({ id: T.id });
    if (!ok) throw new TabletError("Cet appareil n'est plus relié : donnez-lui un nouveau code.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "tablet.take_over",
      entityType: "tablet_device",
      entityId: d.id,
      before: { createdBy: d.createdBy },
      after: { createdBy: ctx.userId, name: d.name },
    });
  });
}
