import { and, eq, gte, inArray, isNotNull, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { MAX_AUTO_FAILURES } from "@/lib/integrations/health";
import { CASHPAD_PROVIDER } from "@/lib/cashpad/client";
import { PENNYLANE_PROVIDER } from "@/lib/services/finance/pennylane";
import { MAIL_PROVIDER, PANNE_SIGNALEE } from "@/lib/services/core/mail";
import { dispatchNotification, membersWith } from "@/lib/services/core/notification-center";

/**
 * Connexion coupée (audit 360°, C07-048) : boîte d'envoi refusée par Gmail, caisse ou comptabilité dont la lecture automatique
 * a échoué 6 fois de suite. Avant, seule la page Connexions le disait : les plannings ne partaient plus et les ventes
 * n'arrivaient plus sans que personne soit prévenu. Passe du planificateur : un message par panne, jamais un par essai.
 */
const TEXTE: Record<string, { title: string; body: string; href: string }> = {
  [MAIL_PROVIDER]: {
    title: "Boîte d'envoi Gmail coupée",
    body: "Gmail refuse l'accès : vos e-mails ne partent plus de cette boîte. Reliez-la à nouveau.",
    href: "/equipe/emails",
  },
  [CASHPAD_PROVIDER]: {
    title: "Caisse Cashpad : ventes plus lues",
    body: "Six essais de suite ont échoué. ALTAIR réessaie une fois par jour : vérifiez l'accès ou relancez la lecture.",
    href: "/ventes/caisse",
  },
  [PENNYLANE_PROVIDER]: {
    title: "Pennylane : données plus lues",
    body: "Six essais de suite ont échoué. ALTAIR réessaie une fois par jour : vérifiez l'accès ou relancez la lecture.",
    href: "/banque/pennylane",
  },
};

export async function signalerConnexionsCoupees(dbx: DB = defaultDb): Promise<number> {
  const C = schema.integrationConnections;
  const marque = sql`coalesce(${C.publicConfig}, '{}'::jsonb) ? ${PANNE_SIGNALEE}`;
  const connues = inArray(C.provider, Object.keys(TEXTE));
  // Reliée de nouveau : la prochaine panne sera signalée.
  await dbx
    .update(C)
    .set({ publicConfig: sql`${C.publicConfig} - ${PANNE_SIGNALEE}::text` })
    .where(and(connues, eq(C.status, "connected"), marque));
  const coupee = and(
    connues,
    eq(C.status, "error"),
    isNotNull(C.secretEnc),
    // Jamais reliée : la personne qui l'a saisie a vu l'erreur à l'écran.
    isNotNull(C.lastSyncAt),
    or(eq(C.provider, MAIL_PROVIDER), gte(C.consecutiveFailures, MAX_AUTO_FAILURES)),
    sql`not (${marque})`,
  );
  const rows = await dbx.select({ id: C.id }).from(C).where(coupee).limit(200);
  let n = 0;
  for (const { id } of rows)
    try {
      await dbx.transaction(async (tx) => {
        const [c] = await tx
          .update(C)
          .set({
            publicConfig: sql`coalesce(${C.publicConfig}, '{}'::jsonb) || ${JSON.stringify({ [PANNE_SIGNALEE]: true })}::jsonb`,
          })
          .where(and(eq(C.id, id), coupee))
          .returning({ org: C.organizationId, establishmentId: C.establishmentId, provider: C.provider });
        if (!c) return;
        const who = await membersWith(tx, c.org, "connect.manage", c.establishmentId);
        if (!who.length) return;
        await dispatchNotification(tx, c.org, who, {
          category: "connexions",
          kind: "connexion_coupee",
          establishmentId: c.establishmentId,
          ...TEXTE[c.provider]!,
        });
        n++;
      });
    } catch (e) {
      console.error("[connexions coupées]", id, e);
    }
  return n;
}
