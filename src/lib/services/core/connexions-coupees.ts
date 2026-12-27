import { and, desc, eq, gte, inArray, isNotNull, lt, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { MAX_AUTO_FAILURES } from "@/lib/integrations/health";
import { CASHPAD_PROVIDER } from "@/lib/cashpad/client";
import { CLUB_PROVIDER } from "@/lib/integrations/club-groupes";
import { PENNYLANE_KINDS } from "@/lib/pennylane/client";
import { addDays } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { ADS_BACK, META_ADS_PROVIDER } from "@/lib/services/marketing/ads";
import { PENNYLANE_PROVIDER } from "@/lib/services/finance/pennylane-commun";
import { MAIL_PROVIDER, PANNE_SIGNALEE } from "@/lib/services/core/mail";
import { organisationOuverte } from "@/lib/services/core/access";
import { closurePending, FIRST_SYNC_DAYS, type CashpadConfig } from "@/lib/services/finance/cashpad";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, membersWith, mustReach } from "@/lib/services/core/notification-commun";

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
      // Personne n'a été prévenu (aucun responsable, ou sujet coupé par tous) : la panne reste à dire (C16-192), sans une ligne
      // d'historique à chaque passe (C16-208).
      const told = await ifSomeoneTold(dbx, async (tx) => {
        const [c] = await tx
          .update(C)
          .set({
            publicConfig: sql`coalesce(${C.publicConfig}, '{}'::jsonb) || ${JSON.stringify({ [PANNE_SIGNALEE]: true })}::jsonb`,
          })
          .where(and(eq(C.id, id), coupee))
          .returning({ org: C.organizationId, establishmentId: C.establishmentId, provider: C.provider });
        if (!c) return false;
        const who = await membersWith(tx, c.org, "connect.manage", c.establishmentId);
        const r = await dispatchNotification(tx, c.org, who, {
          category: "connexions",
          kind: "connexion_coupee",
          establishmentId: c.establishmentId,
          ...TEXTE[c.provider]!,
        });
        mustReach(r);
        return true;
      });
      if (told) n++;
    } catch (e) {
      console.error("[connexions coupées]", id, e);
    }
  }
  return n;
}

/** Listes déjà signalées comme non lues, dans la configuration de la connexion. */
const INCOMPLETE = "lectureIncomplete";

/**
 * Pennylane lu en partie (C16-229) : une liste refusée à chaque fois (droit retiré sur la clé) laissait les autres passer. La
 * lecture comptait comme réussie, et les factures ou la banque n'avançaient plus sans que personne ne le sache. Après six
 * lectures de suite, une fois par panne ; jamais pour une liste qui n'a pas été lue une seule fois (droit non donné exprès).
 */
export async function signalerLecturesIncompletes(dbx: DB = defaultDb): Promise<number> {
  const C = schema.integrationConnections,
    R = schema.integrationSyncRuns,
    O = schema.organizations;
  const href = TEXTE[PENNYLANE_PROVIDER]!.href;
  const rows = await dbx
    .select({ c: C, modulePacks: O.modulePacks })
    .from(C)
    .innerJoin(O, eq(O.id, C.organizationId))
    .where(
      and(
        eq(C.provider, PENNYLANE_PROVIDER),
        eq(C.status, "connected"),
        isNotNull(C.secretEnc),
        organisationOuverte(C.organizationId),
      ),
    );
  let n = 0;
  for (const { c, modulePacks } of rows) {
    if (pathHidden(href, viewOf({ modulePacks }))) continue;
    try {
      const runs = and(
        eq(R.organizationId, c.organizationId),
        eq(R.provider, c.provider),
        c.establishmentId ? eq(R.establishmentId, c.establishmentId) : undefined,
        ne(R.outcome, "error"),
      );
      const last = await dbx
        .select({ errors: R.errors })
        .from(R)
        .where(runs)
        .orderBy(desc(R.startedAt))
        .limit(MAX_AUTO_FAILURES);
      const refused: string[] = [];
      for (const { kind } of PENNYLANE_KINDS) {
        if (last.length < MAX_AUTO_FAILURES || !last.every((r) => kind in (r.errors as object))) continue;
        const [before] = await dbx
          .select({ id: R.id })
          .from(R)
          .where(and(runs, sql`not (${R.errors} ? ${kind})`))
          .limit(1);
        if (before) refused.push(kind);
      }
      const known = ((c.publicConfig ?? {}) as { [INCOMPLETE]?: string[] })[INCOMPLETE] ?? [];
      // Encore en panne après un essai de moins : la marque ne tombe que lorsque la dernière lecture a tout relu.
      const still = known.filter((k) => !!last[0] && k in (last[0].errors as object));
      const marked = [...new Set([...still, ...refused])];
      const fresh = refused.filter((k) => !known.includes(k));
      if (!fresh.length && marked.length === known.length) continue;
      const mark = (tx: Pick<DB, "update">, value: string[]) =>
        tx
          .update(C)
          .set({
            publicConfig: value.length
              ? sql`coalesce(${C.publicConfig}, '{}'::jsonb) || ${JSON.stringify({ [INCOMPLETE]: value })}::jsonb`
              : sql`${C.publicConfig} - ${INCOMPLETE}::text`,
          })
          // Un autre passage vient de le dire : rien à refaire.
          .where(
            and(
              eq(C.id, c.id),
              sql`coalesce(${C.publicConfig} -> ${INCOMPLETE}::text, '[]'::jsonb) = ${JSON.stringify(known)}::jsonb`,
            ),
          )
          .returning({ id: C.id });
      if (!fresh.length) {
        await mark(dbx, marked);
        continue;
      }
      const told = await ifSomeoneTold(dbx, async (tx) => {
        if (!(await mark(tx, marked)).length) return false;
        const names = PENNYLANE_KINDS.filter((k) => marked.includes(k.kind)).map((k) => k.label.toLowerCase());
        const r = await dispatchNotification(
          tx,
          c.organizationId,
          await membersWith(tx, c.organizationId, "connect.manage", c.establishmentId),
          {
            category: "connexions",
            kind: "lecture_incomplete",
            establishmentId: c.establishmentId,
            title: "Pennylane : une partie des données n'est plus lue",
            body: `Pas lu depuis plusieurs essais : ${names.join(", ")}. Le reste continue. Le motif est sur la page Pennylane, souvent un droit à cocher sur la clé.`,
            href,
          },
        );
        mustReach(r);
        return true;
      });
      if (told) n++;
    } catch (e) {
      console.error("[lecture incomplète]", c.id, e);
    }
  }
  return n;
}

/** Clôtures déjà signalées, dans la configuration de la connexion. */
const CLOTURES_DITES = "cloturesSignalees";

/**
 * Clôtures Cashpad refusées ou incomplètes (C16-235) : la caisse reste « reliée », et le chiffre d'affaires de ces jours était
 * trop bas sans que personne ne le sache. Un message pour toutes les nouvelles, une seule fois par clôture ; la relecture
 * de chaque jour continue (cashpad.ts), et l'alerte se règle quand tout est rentré.
 */
export async function signalerVentesIncompletes(dbx: DB = defaultDb, today = todayParis()): Promise<number> {
  const C = schema.integrationConnections,
    O = schema.organizations;
  const href = TEXTE[CASHPAD_PROVIDER]!.href;
  const rows = await dbx
    .select({ c: C, modulePacks: O.modulePacks })
    .from(C)
    .innerJoin(O, eq(O.id, C.organizationId))
    .where(
      and(
        eq(C.provider, CASHPAD_PROVIDER),
        eq(C.status, "connected"),
        isNotNull(C.secretEnc),
        organisationOuverte(C.organizationId),
      ),
    );
  let n = 0;
  for (const { c, modulePacks } of rows) {
    if (pathHidden(href, viewOf({ modulePacks }))) continue;
    try {
      const cfg = (c.publicConfig ?? {}) as Partial<CashpadConfig> & { [CLOTURES_DITES]?: number[] };
      const known = cfg[CLOTURES_DITES] ?? [];
      // Plus ancienne que la relecture de chaque jour : ALTAIR n'y revient plus, elle n'est pas dite non plus.
      const pending = (cfg.closures ?? []).filter(
        (l) => closurePending(l) && (!l.day || l.day >= addDays(today, -FIRST_SYNC_DAYS)),
      );
      const fresh = pending.filter((l) => !known.includes(l.sequentialId));
      if (!fresh.length) continue;
      const told = await ifSomeoneTold(dbx, async (tx) => {
        const [marked] = await tx
          .update(C)
          .set({
            publicConfig: sql`${C.publicConfig} || ${JSON.stringify({ [CLOTURES_DITES]: pending.map((l) => l.sequentialId) })}::jsonb`,
          })
          // Un autre passage vient de le dire : rien à refaire.
          .where(
            and(
              eq(C.id, c.id),
              sql`coalesce(${C.publicConfig} -> ${CLOTURES_DITES}::text, '[]'::jsonb) = ${JSON.stringify(known)}::jsonb`,
            ),
          )
          .returning({ id: C.id });
        if (!marked) return false;
        const days = [...new Set(fresh.flatMap((l) => l.day ?? []))].sort();
        const named = days.slice(-3).map((d) => d.split("-").reverse().join("/"));
        const which = !days.length
          ? ""
          : days.length > 3
            ? ` Derniers jours concernés : ${named.join(", ")}.`
            : ` ${days.length > 1 ? "Jours concernés" : "Jour concerné"} : ${named.join(", ")}.`;
        const r = await dispatchNotification(
          tx,
          c.organizationId,
          await membersWith(tx, c.organizationId, ["connect.manage", "sales.view"], c.establishmentId),
          {
            category: "connexions",
            kind: "ventes_incompletes",
            establishmentId: c.establishmentId,
            title:
              fresh.length > 1
                ? `Caisse Cashpad : ${fresh.length} clôtures incomplètes`
                : "Caisse Cashpad : une clôture incomplète",
            body: `Des tickets manquent dans vos ventes : le chiffre d'affaires affiché est trop bas.${which} Le motif est sur la page Caisse.`,
            href,
          },
        );
        mustReach(r);
        return true;
      });
      if (told) n++;
    } catch (e) {
      console.error("[ventes incomplètes]", c.id, e);
    }
  }
  return n;
}
