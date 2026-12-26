import { and, eq, gte, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { MAX_AUTO_FAILURES } from "@/lib/integrations/health";
import { CASHPAD_PROVIDER } from "@/lib/cashpad/client";
import { CLUB_PROVIDER } from "@/lib/integrations/club-groupes";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { ADS_BACK, META_ADS_PROVIDER } from "@/lib/services/marketing/ads";
import { PENNYLANE_PROVIDER } from "@/lib/services/finance/pennylane-commun";
import { MAIL_PROVIDER, PANNE_SIGNALEE } from "@/lib/services/core/mail";
import { organisationOuverte } from "@/lib/services/core/access";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith, reachedSomeone } from "@/lib/services/core/notification-commun";

/**
 * Connexion coupée (audit 360°, C07-048) : boîte d'envoi refusée par Gmail, caisse ou comptabilité dont la lecture automatique
 * a échoué 6 fois de suite. Avant, seule la page Connexions le disait : les plannings ne partaient plus et les ventes
 * n'arrivaient plus sans que personne soit prévenu. Depuis C16-115, aussi le Club des restaurants (demandes de groupes, qui reste
 * « relié » pendant ses échecs) et la publicité Meta (accès refusé, environ tous les 60 jours). Passe du planificateur : un message par panne, jamais un par essai.
 */
const TEXTE: Record<string, { title: string; body: string; href: string }> = {
  [MAIL_PROVIDER]: {
    title: "Boîte d'envoi Gmail coupée",
    body: "Gmail refuse l'accès : vos e-mails ne partent plus de cette boîte. Reliez-la à nouveau.",
    href: "/equipe/emails",
  },
  [CASHPAD_PROVIDER]: {
    title: "Caisse Cashpad : les ventes ne sont plus lues",
    body: "Six essais de suite ont échoué. ALTAIR réessaie une fois par jour : vérifiez l'accès ou relancez la lecture.",
    href: "/ventes/caisse",
  },
  [PENNYLANE_PROVIDER]: {
    title: "Pennylane : les données ne sont plus lues",
    body: "Six essais de suite ont échoué. ALTAIR réessaie une fois par jour : vérifiez l'accès ou relancez la lecture.",
    href: "/banque/pennylane",
  },
  [CLUB_PROVIDER]: {
    title: "Club des restaurants : les groupes ne sont plus lus",
    body: "Les nouvelles demandes de groupes n'arrivent plus dans ALTAIR. Vérifiez l'accès au Club, ou reliez-le à nouveau.",
    href: "/groupes",
  },
  [META_ADS_PROVIDER]: {
    title: "Publicité Meta : les dépenses ne sont plus lues",
    body: "Meta refuse l'accès : ALTAIR ne peut plus surveiller votre budget. Reliez la publicité à nouveau.",
    href: ADS_BACK,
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
    .where(and(connues, eq(C.status, "connected"), lt(C.consecutiveFailures, 1), marque));
  const coupee = and(
    connues,
    isNotNull(C.secretEnc),
    // Société suspendue : rien ne part, la panne sera signalée à la réouverture au lieu d'être notée pour rien.
    organisationOuverte(C.organizationId),
    // Jamais reliée : la personne qui l'a saisie a vu l'erreur à l'écran.
    isNotNull(C.lastSyncAt),
    or(
      // Accès refusé : ALTAIR ne réessaie pas seul, il faut relier à nouveau.
      and(inArray(C.provider, [MAIL_PROVIDER, META_ADS_PROVIDER, CLUB_PROVIDER]), eq(C.status, "error")),
      and(inArray(C.status, ["error", "connected"]), gte(C.consecutiveFailures, MAX_AUTO_FAILURES)),
    ),
    sql`not (${marque})`,
  );
  const O = schema.organizations;
  const rows = await dbx
    .select({ id: C.id, provider: C.provider, modulePacks: O.modulePacks })
    .from(C)
    .innerJoin(O, eq(O.id, C.organizationId))
    // Sans plafond (C12-111) : les connexions d'un module fermé, jamais marquées, prenaient les places des autres.
    .where(coupee);
  let n = 0;
  for (const { id, provider, modulePacks } of rows) {
    // Module fermé : la page qui répare n'existe plus pour cette société.
    if (
      [CLUB_PROVIDER, META_ADS_PROVIDER].includes(provider) &&
      pathHidden(TEXTE[provider]!.href, viewOf({ modulePacks }))
    )
      continue;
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
        const told = await dispatchNotification(tx, c.org, who, {
          category: "connexions",
          kind: "connexion_coupee",
          establishmentId: c.establishmentId,
          ...TEXTE[c.provider]!,
        });
        if (reachedSomeone(told)) n++;
        // Personne n'a été prévenu (aucun responsable, ou sujet coupé par tous) : la panne reste à dire (C16-192).
        else
          await tx
            .update(C)
            .set({ publicConfig: sql`${C.publicConfig} - ${PANNE_SIGNALEE}::text` })
            .where(eq(C.id, id));
      });
    } catch (e) {
      console.error("[connexions coupées]", id, e);
    }
  }
  return n;
}
