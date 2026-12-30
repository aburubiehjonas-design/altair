/**
 * ALTAIR Connect, centre des connexions : catalogue, santé de chaque connexion, historique des synchronisations,
 * synchronisation manuelle et automatique (planificateur interne, reprise progressive après erreur), déconnexion
 * avec effacement des données lues. Aucune connexion n'est simulée : seuls les connecteurs réellement codés
 * (Pennylane, Gmail en envoi, clé Anthropic) ont des actions ; les autres affichent leur mode de secours.
 */
import { ordreNom } from "@/lib/db/contient";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { organisationOuverte } from "@/lib/services/core/access";
import { assertPermission, hasPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { PACK_CODES, SALES_READING_PACKS, type PackCode } from "@/lib/modules/packs";
import { CLUB_PROVIDER } from "@/lib/integrations/club-groupes";
import { META_ADS_PROVIDER } from "@/lib/services/marketing/ads";
import { CONNECTORS, connectorAvailability, type ConnectorDef } from "@/lib/integrations/registry";
import {
  MAX_AUTO_FAILURES,
  connectionHealth,
  isValidInterval,
  nextSyncAfter,
  type Health,
} from "@/lib/integrations/health";
import { PENNYLANE_KINDS, type Fetcher } from "@/lib/pennylane/client";
import { listEstablishments } from "@/lib/services/account/structure";
import { connexionInchangee } from "@/lib/services/core/sync-journal";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { PENNYLANE_PROVIDER } from "@/lib/services/finance/pennylane-commun";
import { disconnectPennylane } from "@/lib/services/finance/pennylane-connexion";
import { runPennylaneSync, syncPennylane } from "@/lib/services/finance/pennylane";
import { GOOGLE_LISTING_PROVIDER, READ_AT_GOOGLE } from "@/lib/services/marketing/google-review-cleanup";
import { MAIL_PROVIDER, disconnectMail, saveMailSettings } from "@/lib/services/core/mail";
import { noticeDisconnected, noticeOwners } from "@/lib/services/account/owner-notices";
import { AI_PROVIDER, removeAiKey } from "@/lib/services/steering/ai-budget";
import { GOOGLE_ACCOUNT_PROVIDER, disconnectGoogleAccount } from "@/lib/services/account/google-account";
import { CASHPAD_PROVIDER, disconnectCashpad, runCashpadSync } from "@/lib/services/finance/cashpad";
import { DomainError } from "@/lib/errors";

export class ConnectError extends DomainError {}

const IC = schema.integrationConnections;
const RUNS = schema.integrationSyncRuns;

/** Connecteurs qu'ALTAIR sait réellement lire, établissement par établissement (synchronisation manuelle et automatique). */
export const SYNCABLE_PROVIDERS = [PENNYLANE_PROVIDER, CASHPAD_PROVIDER] as const;
/** Connecteurs dont un accès peut être enregistré dans ALTAIR (donc déconnecté). */
export const DISCONNECTABLE_PROVIDERS = [
  PENNYLANE_PROVIDER,
  CASHPAD_PROVIDER,
  MAIL_PROVIDER,
  AI_PROVIDER,
  GOOGLE_ACCOUNT_PROVIDER,
] as const;
/** Page où l'accès se saisit (jeton, mot de passe d'application, clé). */
export const SETUP_HREF: Record<string, string> = {
  [PENNYLANE_PROVIDER]: "/banque/pennylane",
  [CASHPAD_PROVIDER]: "/ventes/caisse",
  [MAIL_PROVIDER]: "/equipe/emails",
  [GOOGLE_ACCOUNT_PROVIDER]: "/administration/connexions",
  meta: "/administration/connexions",
};
const isSyncable = (p: string) => (SYNCABLE_PROVIDERS as readonly string[]).includes(p);
const isPerEstablishment = isSyncable;

/** Paramètres de correspondance : quel champ de l'éditeur alimente quel champ d'ALTAIR (lecture seule, documentés dans le code du connecteur). */
export const MAPPINGS: Record<string, { from: string; to: string; note?: string }[]> = {
  [PENNYLANE_PROVIDER]: [
    {
      from: "id (ou v2_id)",
      to: "Identifiant externe",
      note: "Clé anti-doublon : une pièce relue est mise à jour, jamais dupliquée.",
    },
    {
      from: "invoice_number",
      to: "Numéro de pièce",
      note: "Rapproché du numéro des factures d'achat d'ALTAIR (sans tenir compte des majuscules ni de la ponctuation).",
    },
    { from: "date / deadline", to: "Date / échéance" },
    { from: "amount", to: "Montant TTC", note: "Si le numéro diffère : même montant TTC à 5 jours près." },
    { from: "remaining_amount_with_tax", to: "Reste à payer ou à encaisser" },
    { from: "payment_status (paid, to_be_paid, partial…)", to: "Statut de paiement (payé, à payer, partiel, inconnu)" },
    { from: "supplier.name / customer.name", to: "Tiers" },
  ],
  [CASHPAD_PROVIDER]: [
    {
      from: "Clôture (sequential_id)",
      to: "Lot de ventes « Caisse Cashpad »",
      note: "Une clôture n'est lue qu'une fois ; un ticket déjà importé n'est jamais compté deux fois.",
    },
    { from: "Ticket (date, n°, serveur, table, couverts, mode de consommation)", to: "Ticket de vente" },
    {
      from: "Lignes (produit, code, quantité, prix, TVA)",
      to: "Lignes de vente",
      note: "Reliées aux fiches techniques : consommation théorique des stocks et coût matière.",
    },
    { from: "Paiements (moyen, montant)", to: "Paiements du ticket", note: "Gardés si leur somme égale le ticket." },
    { from: "Journée en cours (live_data)", to: "Caisse en direct", note: "Affichée, jamais enregistrée." },
  ],
  [MAIL_PROVIDER]: [
    {
      from: "Adresse Gmail et nom d'expéditeur",
      to: "Expéditeur des e-mails d'ALTAIR",
      note: "Envoi seulement : aucune lecture de la boîte.",
    },
  ],
  [GOOGLE_ACCOUNT_PROVIDER]: [
    {
      from: "E-mail du compte Google",
      to: "Compte relié (affiché, jamais modifié)",
      note: "Connexion en un clic chez Google : aucun mot de passe saisi dans ALTAIR.",
    },
    {
      from: "Autorisation « gérer vos fiches d'établissement »",
      to: "Fiche d'établissement Google",
      note: "Lecture des avis et de la fiche (accès accordé par Google le 10/12/2026).",
    },
    {
      from: "Avis Google",
      to: "Marketing › Google › Avis",
      note: "Réponse publiée sur Google seulement si la publication automatique est activée pour la note (Réglages › Modules, « Réponses aux avis »).",
    },
  ],
};

export interface ConnectionView {
  id: string | null;
  establishmentId: string | null;
  establishmentName: string | null;
  status: string;
  health: Health;
  hasSecret: boolean;
  lastSyncAt: Date | null;
  lastError: string | null;
  autoSync: boolean;
  syncIntervalHours: number;
  nextSyncAt: Date | null;
  consecutiveFailures: number;
}

type Row = typeof IC.$inferSelect;
/** Un service sans lecture de données (envoi d'e-mails, clé d'IA) ne « vieillit » pas : seul l'état du dernier test compte. */
function rowHealth(r: Row | null, now: Date): Health {
  const h = connectionHealth(
    r
      ? {
          status: r.status,
          hasSecret: !!r.secretEnc,
          lastSyncAt: r.lastSyncAt,
          autoSync: r.autoSync,
          syncIntervalHours: r.syncIntervalHours,
          consecutiveFailures: r.consecutiveFailures,
        }
      : null,
    now,
  );
  return r && !isSyncable(r.provider) && h === "stale" ? "healthy" : h;
}
const view = (r: Row | null, now: Date, est: { id: string; name: string } | null): ConnectionView => ({
  id: r?.id ?? null,
  establishmentId: est?.id ?? r?.establishmentId ?? null,
  establishmentName: est?.name ?? null,
  status: r?.status ?? "not_configured",
  health: rowHealth(r, now),
  hasSecret: !!r?.secretEnc,
  lastSyncAt: r?.lastSyncAt ?? null,
  lastError: r?.lastError ?? null,
  autoSync: r?.autoSync ?? false,
  syncIntervalHours: r?.syncIntervalHours ?? 24,
  nextSyncAt: r?.nextSyncAt ?? null,
  consecutiveFailures: r?.consecutiveFailures ?? 0,
});

/** Gravité pour résumer plusieurs connexions d'un même service (la pire l'emporte). */
const SEVERITY: Record<Health, number> = {
  suspended: 6,
  failing: 5,
  stale: 4,
  never_synced: 3,
  healthy: 2,
  disabled: 1,
  not_configured: 0,
};
export const worstHealth = (hs: readonly Health[]): Health =>
  hs.reduce<Health>((w, h) => (SEVERITY[h] > SEVERITY[w] ? h : w), "not_configured");

/** Connexions visibles : celles de l'organisation, au niveau organisation ou d'un établissement accessible. */
async function visibleConnections(ctx: AccessContext, dbx: DB, provider?: string) {
  const scope =
    ctx.establishmentIds === null
      ? undefined
      : or(
          isNull(IC.establishmentId),
          ctx.establishmentIds.length ? inArray(IC.establishmentId, [...ctx.establishmentIds]) : sql`false`,
        );
  return dbx
    .select()
    .from(IC)
    .where(and(eq(IC.organizationId, ctx.organizationId), provider ? eq(IC.provider, provider) : undefined, scope));
}

/** Comptes suivis par l'accueil : ce qui s'arrête quand ils ne répondent plus, et qui les voit dans Réglages › Connexions. */
const HOME_WATCH: readonly {
  key: string;
  providers: readonly string[];
  name: string;
  stops: string;
  right: Permission;
  packs: readonly PackCode[];
  /** Accès refusé : ALTAIR ne réessaie pas seul, inutile d'attendre trois échecs. */
  refused?: true;
  /** Seule une personne qui voit tous les restaurants peut relier ce compte. */
  everyPlace?: true;
}[] = [
  {
    key: "gmail",
    providers: [MAIL_PROVIDER],
    name: "La boîte d'envoi Gmail",
    stops: "vos e-mails ne partent plus de cette boîte",
    right: "team.view",
    packs: PACK_CODES,
    refused: true,
    everyPlace: true,
  },
  {
    key: "pennylane",
    providers: [PENNYLANE_PROVIDER],
    name: "Pennylane",
    stops: "les factures ne sont plus mises à jour",
    right: "bank.view",
    packs: ["finance"],
  },
  {
    key: "cashpad",
    providers: [CASHPAD_PROVIDER],
    name: "La caisse Cashpad",
    stops: "les ventes ne sont plus mises à jour",
    right: "sales.view",
    packs: SALES_READING_PACKS,
  },
  {
    key: "google",
    providers: [GOOGLE_ACCOUNT_PROVIDER, GOOGLE_LISTING_PROVIDER],
    name: "Google",
    stops: "les avis et la fiche ne sont plus mis à jour",
    right: "reviews.view",
    packs: ["marketing"],
  },
  {
    key: "meta",
    providers: ["meta"],
    name: "Facebook et Instagram",
    stops: "les publications ne partent plus",
    right: "marketing.view",
    packs: ["marketing"],
  },
  {
    key: "club",
    providers: [CLUB_PROVIDER],
    name: "Le Club des groupes",
    stops: "les nouvelles demandes de groupes n'arrivent plus",
    right: "reservations.view",
    packs: ["marketing"],
    refused: true,
  },
  {
    key: "meta_ads",
    providers: [META_ADS_PROVIDER],
    name: "La publicité Meta",
    stops: "votre budget n'est plus surveillé",
    right: "marketing.view",
    packs: ["marketing"],
    refused: true,
  },
];
/** Une lecture automatique ratée se reprend seule : elle n'est signalée qu'au troisième échec de suite. */
const FAILURES_BEFORE_HOME = 3;
const REFUSED = new Set(HOME_WATCH.flatMap((w) => (w.refused ? w.providers : [])));

/** Comptes reliés qui ne répondent plus, une ligne par service, pour les restaurants demandés (accueil « À faire »). */
export async function brokenConnections(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  packs: readonly PackCode[],
  dbx: DB = defaultDb,
): Promise<{ key: string; name: string; stops: string; places: string[]; establishmentId: string | null }[]> {
  assertPermission(ctx, "connect.manage");
  const watched = HOME_WATCH.filter(
    (w) =>
      hasPermission(ctx, w.right) &&
      w.packs.some((p) => packs.includes(p)) &&
      (!w.everyPlace || ctx.establishmentIds === null),
  );
  if (!watched.length) return [];
  const down = (await visibleConnections(ctx, dbx)).filter(
    (r) =>
      r.secretEnc &&
      r.status !== "disabled" &&
      // Compte Google commun : « Relier » serait refusé à qui ne voit pas tous les restaurants (C07-235).
      (r.provider !== GOOGLE_ACCOUNT_PROVIDER || ctx.establishmentIds === null) &&
      (r.establishmentId === null || establishmentIds.includes(r.establishmentId)) &&
      (r.autoSync && !(REFUSED.has(r.provider) && r.status === "error")
        ? r.consecutiveFailures >= FAILURES_BEFORE_HOME
        : // Publicité (C04-415) : relue toutes les 6 heures sans `autoSync`, une panne qui dure ne se voyait nulle part.
          r.status === "error" || (r.provider === META_ADS_PROVIDER && r.consecutiveFailures >= FAILURES_BEFORE_HOME)),
  );
  if (!down.length) return [];
  const names = new Map((await listEstablishments(ctx, dbx)).map((r) => [r.e.id, r.e.name]));
  return watched.flatMap(({ key, providers, name, stops }) => {
    const mine = down.filter((r) => providers.includes(r.provider));
    const places = mine.flatMap((r) => (r.establishmentId ? [names.get(r.establishmentId) ?? ""] : [])).filter(Boolean);
    // Le premier restaurant touché : le lien de l'accueil ouvre sa page, pas celle d'un restaurant qui marche.
    const establishmentId = mine.find((r) => r.establishmentId)?.establishmentId ?? null;
    return mine.length ? [{ key, name, stops, places: [...new Set(places)], establishmentId }] : [];
  });
}

/** Catalogue : chaque connecteur avec sa disponibilité (registre) et la santé réelle de ses connexions. */
export async function connectOverview(ctx: AccessContext, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "connect.view");
  const rows = await visibleConnections(ctx, dbx);
  const ests = (await listEstablishments(ctx, dbx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  const estName = new Map(ests.map((e) => [e.id, e]));
  const items = CONNECTORS.map((def) => {
    const mine = rows.filter((r) => r.provider === def.provider);
    const connections = mine.map((r) =>
      view(r, now, r.establishmentId ? (estName.get(r.establishmentId) ?? null) : null),
    );
    const health = worstHealth(connections.map((c) => c.health));
    const lastSyncAt =
      connections
        .map((c) => c.lastSyncAt)
        .filter((d): d is Date => !!d)
        .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    const nextSyncAt =
      connections
        .map((c) => c.nextSyncAt)
        .filter((d): d is Date => !!d)
        .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    const errors = connections
      .filter((c) => c.lastError)
      .map((c) => ({ establishmentName: c.establishmentName, message: c.lastError! }));
    return {
      def,
      availability: connectorAvailability(def),
      connections,
      health,
      lastSyncAt,
      nextSyncAt,
      errors,
      actionable: (DISCONNECTABLE_PROVIDERS as readonly string[]).includes(def.provider),
      syncable: isSyncable(def.provider),
    };
  });
  const active = items.filter((i) => i.connections.some((c) => c.hasSecret));
  return {
    items,
    summary: {
      catalogue: items.length,
      connected: active.length,
      healthy: active.filter((i) => i.health === "healthy").length,
      attention: active.filter((i) => ["failing", "suspended", "stale", "never_synced"].includes(i.health)).length,
      autoSync: rows.filter((r) => r.autoSync && r.secretEnc).length,
    },
  };
}

/** Fiche d'un connecteur : connexions (une par établissement pour Pennylane), historique, données détenues, correspondances. */
export async function connectorDetail(
  ctx: AccessContext,
  provider: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "connect.view");
  const def = CONNECTORS.find((c) => c.provider === provider);
  if (!def) return null;
  const rows = await visibleConnections(ctx, dbx, provider);
  const ests = (await listEstablishments(ctx, dbx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  const connections = isPerEstablishment(provider)
    ? ests.map((e) => view(rows.find((r) => r.establishmentId === e.id) ?? null, now, e))
    : [view(rows.find((r) => r.establishmentId === null) ?? null, now, null)];
  const estIds = ests.map((e) => e.id);
  // Lectures par établissement (Pennylane, plateformes de réservation) limitées aux établissements accessibles ; lectures globales sinon.
  const estScope = estIds.length ? inArray(RUNS.establishmentId, estIds) : sql`false`;
  const runScope = isPerEstablishment(provider) ? estScope : or(isNull(RUNS.establishmentId), estScope);
  const history = await dbx
    .select({ r: RUNS, est: schema.establishments.name })
    .from(RUNS)
    .leftJoin(schema.establishments, eq(schema.establishments.id, RUNS.establishmentId))
    .where(and(eq(RUNS.organizationId, ctx.organizationId), eq(RUNS.provider, provider), runScope))
    .orderBy(desc(RUNS.startedAt))
    .limit(50);
  return {
    def,
    availability: connectorAvailability(def),
    connections,
    history: history.map((h) => ({ ...h.r, establishmentName: h.est })),
    held: await dataHeld(ctx, provider, estIds, dbx),
    missing: await missingData(def, connections, dbx, ctx),
    mapping: MAPPINGS[provider] ?? [],
    syncable: isSyncable(provider),
    /** Déconnecter retire aussi les données lues. Pas pour Cashpad : ce sont les ventes du restaurant (C12-146). */
    erasesData: provider === PENNYLANE_PROVIDER,
    actionable: (DISCONNECTABLE_PROVIDERS as readonly string[]).includes(provider),
    setupHref: SETUP_HREF[provider] ?? null,
    perEstablishment: isPerEstablishment(provider),
  };
}

/** Données issues du service actuellement conservées dans ALTAIR (une ligne par restaurant et par sorte). */
async function dataHeld(
  ctx: AccessContext,
  provider: string,
  estIds: string[],
  dbx: DB,
): Promise<{ label: string; count: number; establishmentName: string | null }[]> {
  if (!estIds.length) return [];
  const est = schema.establishments.name;
  if (provider === CASHPAD_PROVIDER) {
    const B = schema.salesImportBatches;
    const rows = await dbx
      .select({ establishmentName: est, count: sql<number>`count(*)::int` })
      .from(B)
      .innerJoin(schema.establishments, eq(schema.establishments.id, B.establishmentId))
      .where(
        and(
          eq(B.organizationId, ctx.organizationId),
          inArray(B.establishmentId, estIds),
          eq(B.source, CASHPAD_PROVIDER),
          isNull(B.revertedAt),
        ),
      )
      .groupBy(est)
      .orderBy(asc(est));
    return rows.map((r) => ({ ...r, label: "Clôtures importées dans les ventes" }));
  }
  if (provider === GOOGLE_ACCOUNT_PROVIDER) {
    const V = schema.reviews;
    const rows = await dbx
      .select({ establishmentName: est, count: sql<number>`count(*)::int` })
      .from(V)
      .innerJoin(schema.establishments, eq(schema.establishments.id, V.establishmentId))
      .where(and(eq(V.organizationId, ctx.organizationId), inArray(V.establishmentId, estIds), READ_AT_GOOGLE))
      .groupBy(est)
      .orderBy(asc(est));
    return rows.map((r) => ({ ...r, label: "Avis Google" }));
  }
  if (provider !== PENNYLANE_PROVIDER) return [];
  const P = schema.pennylaneRecords;
  const rows = await dbx
    .select({ kind: P.kind, est: schema.establishments.name, n: sql<number>`count(*)::int` })
    .from(P)
    .innerJoin(schema.establishments, eq(schema.establishments.id, P.establishmentId))
    .where(and(eq(P.organizationId, ctx.organizationId), inArray(P.establishmentId, estIds)))
    .groupBy(P.kind, schema.establishments.name)
    .orderBy(ordreNom(schema.establishments.name), asc(P.kind));
  const label = new Map<string, string>(PENNYLANE_KINDS.map((k) => [k.kind, k.label]));
  return rows.map((r) => ({ label: label.get(r.kind) ?? r.kind, count: r.n, establishmentName: r.est }));
}

/** Données attendues mais absentes : listes non lues (droit manquant) ou service sans accès vérifié. */
async function missingData(
  def: ConnectorDef,
  connections: ConnectionView[],
  dbx: DB,
  ctx: AccessContext,
): Promise<string[]> {
  if (def.provider !== PENNYLANE_PROVIDER) {
    return connections.some((c) => c.hasSecret)
      ? []
      : [`${def.dataScope.replace(/^Souhaité : /, "")} (aucun accès enregistré)`];
  }
  const out: string[] = [];
  const rows = await dbx
    .select({ est: IC.establishmentId, cfg: IC.publicConfig })
    .from(IC)
    .where(
      and(eq(IC.organizationId, ctx.organizationId), eq(IC.provider, PENNYLANE_PROVIDER), isNotNull(IC.secretEnc)),
    );
  for (const c of connections) {
    if (!c.hasSecret) {
      out.push(`${c.establishmentName ?? "Établissement"} : aucune donnée Pennylane (non connecté).`);
      continue;
    }
    const last =
      (
        (rows.find((r) => r.est === c.establishmentId)?.cfg ?? {}) as {
          lastSync?: Record<string, { error: string | null }>;
        }
      ).lastSync ?? {};
    for (const k of PENNYLANE_KINDS) {
      const ks = last[k.kind];
      if (!ks) out.push(`${c.establishmentName} : ${k.label} jamais lues.`);
      else if (ks.error)
        out.push(`${c.establishmentName} : ${k.label} non lues (${ks.error}). Droit requis : ${k.scope}.`);
    }
  }
  return out;
}

/** Active ou coupe la synchronisation automatique d'une connexion (intervalle de 1 à 168 heures). */
export async function setAutoSync(
  ctx: AccessContext,
  provider: string,
  establishmentId: string,
  input: { enabled: boolean; intervalHours: number },
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "connect.manage");
  if (!isSyncable(provider)) throw new ConnectError("Ce service ne se synchronise pas automatiquement.");
  if (!isValidInterval(input.intervalHours)) throw new ConnectError("Intervalle entre 1 et 168 heures.");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [c] = await dbx
    .select()
    .from(IC)
    .where(
      and(
        eq(IC.organizationId, ctx.organizationId),
        eq(IC.provider, provider),
        eq(IC.establishmentId, establishmentId),
      ),
    );
  if (!c?.secretEnc || c.status === "disabled")
    throw new ConnectError("Connectez d'abord ce service pour cet établissement.");
  // Activation : première lecture au prochain passage du planificateur si rien n'a été lu depuis un intervalle, sinon à l'échéance normale.
  // L'activation relance aussi une lecture ralentie (compteur d'échecs remis à 0).
  const due = c.lastSyncAt
    ? new Date(Math.max(now.getTime(), c.lastSyncAt.getTime() + input.intervalHours * 3_600_000))
    : now;
  await dbx.transaction(async (tx) => {
    // Déconnecté entre-temps : pas de lecture automatique d'un service sans clé (C12-385).
    const [row] = await tx
      .update(IC)
      .set({
        autoSync: input.enabled,
        syncIntervalHours: input.intervalHours,
        nextSyncAt: input.enabled ? due : null,
        ...(input.enabled ? { consecutiveFailures: 0 } : {}),
      })
      .where(
        and(
          eq(IC.id, c.id),
          eq(IC.organizationId, ctx.organizationId),
          isNotNull(IC.secretEnc),
          ne(IC.status, "disabled"),
        ),
      )
      .returning({ id: IC.id });
    if (!row) throw new ConnectError("Connectez d'abord ce service pour cet établissement.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "connect.auto_sync",
      entityType: "integration",
      entityId: c.id,
      before: { autoSync: c.autoSync, intervalHours: c.syncIntervalHours },
      after: { autoSync: input.enabled, intervalHours: input.intervalHours, establishmentId },
    });
  });
}

/** Synchronisation manuelle depuis la fiche. */
export async function syncNow(
  ctx: AccessContext,
  provider: string,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  if (provider !== PENNYLANE_PROVIDER) throw new ConnectError("Ce service ne se synchronise pas depuis ALTAIR.");
  return syncPennylane(ctx, establishmentId, dbx, fetcher);
}

/**
 * Relie la boîte d'envoi. Invitations, commandes et codes de signature passent par elle et y laissent une copie : une nouvelle
 * adresse s'annonce aux propriétaires (C13-079).
 */
export const connectMailbox = (
  ctx: AccessContext,
  input: Parameters<typeof saveMailSettings>[1],
  appUrl: string,
  dbx: DB = defaultDb,
) =>
  saveMailSettings(ctx, input, appUrl, dbx, (tx, address) =>
    noticeOwners(tx, ctx.organizationId, {
      kind: "boite_envoi_changee",
      title: "Boîte d'envoi changée",
      body: `Les e-mails du restaurant partent maintenant de ${address}, qui en garde une copie. Si personne chez vous ne l'a demandé, déliez cette boîte dans Connexions, puis changez votre mot de passe.`,
      href: "/administration/connexions",
    }),
  );

/** Délie la boîte d'envoi et le dit aux autres propriétaires (C16-263). Rend le nombre d'e-mails en attente abandonnés. */
export const disconnectMailbox = (ctx: AccessContext, dbx: DB = defaultDb) =>
  disconnectMail(ctx, dbx, (tx) => noticeDisconnected(tx, ctx, "gmail"));

/**
 * Déconnexion depuis le centre : accès effacé et, pour un service qui lit des données (Pennylane), toutes les données lues
 * et l'historique des lectures effacés, dans une seule transaction. Rien n'est jamais supprimé chez l'éditeur.
 */
export async function disconnectConnector(
  ctx: AccessContext,
  provider: string,
  establishmentId: string | null,
  dbx: DB = defaultDb,
): Promise<{ recordsDeleted: number; historyDeleted: number }> {
  assertPermission(ctx, "connect.manage");
  if (provider === PENNYLANE_PROVIDER) {
    if (!establishmentId) throw new ConnectError("Choisissez l'établissement à déconnecter.");
    return disconnectPennylane(ctx, establishmentId, dbx);
  }
  if (provider === CASHPAD_PROVIDER) {
    if (!establishmentId) throw new ConnectError("Choisissez l'établissement à déconnecter.");
    return disconnectCashpad(ctx, establishmentId, dbx);
  }
  if (provider === MAIL_PROVIDER) {
    await disconnectMailbox(ctx, dbx);
    return { recordsDeleted: 0, historyDeleted: 0 };
  }
  if (provider === AI_PROVIDER) {
    await removeAiKey(ctx, dbx);
    return { recordsDeleted: 0, historyDeleted: 0 };
  }
  if (provider === GOOGLE_ACCOUNT_PROVIDER) {
    const r = await disconnectGoogleAccount(ctx, dbx);
    return { recordsDeleted: r?.reviewsDeleted ?? 0, historyDeleted: 0 };
  }
  throw new ConnectError("Aucun accès enregistré pour ce service : rien à déconnecter.");
}

/**
 * Planificateur interne : lit les connexions dont la synchronisation automatique est due. Une erreur sur une connexion
 * n'arrête pas les autres ; la connexion en échec est reprogrammée avec un délai croissant (reprise automatique).
 */
export async function runAutoSyncs(now: Date = new Date(), dbx: DB = defaultDb, fetcher?: Fetcher) {
  const due = await dbx
    .select()
    .from(IC)
    .where(
      and(
        eq(IC.autoSync, true),
        isNotNull(IC.secretEnc),
        ne(IC.status, "disabled"),
        inArray(IC.provider, [...SYNCABLE_PROVIDERS]),
        // Sans date et 6 échecs : lecture arrêtée par l'ancienne règle, elle reprend (C07-051).
        or(lte(IC.nextSyncAt, now), and(isNull(IC.nextSyncAt), gte(IC.consecutiveFailures, MAX_AUTO_FAILURES))),
        organisationOuverte(IC.organizationId),
      ),
    )
    .orderBy(asc(IC.nextSyncAt))
    .limit(50);
  let ok = 0,
    failed = 0;
  for (const c of due) {
    try {
      if (c.provider === CASHPAD_PROVIDER) {
        const r = await runCashpadSync(c, { userId: null, trigger: "auto" }, dbx, undefined, now);
        if (r.error) failed++;
        else ok++;
        continue;
      }
      const r = await runPennylaneSync(c, { userId: null, trigger: "auto" }, dbx, fetcher, now);
      if (Object.values(r).some((k) => k && !k.error)) ok++;
      else failed++;
    } catch (e) {
      failed++;
      console.error("[connect] synchronisation automatique", c.id, e);
      // Erreur hors lecture (déchiffrement, base) : on reprogramme quand même, pour ne pas boucler à chaque passage.
      const failures = c.consecutiveFailures + 1;
      await dbx
        .update(IC)
        .set({
          consecutiveFailures: failures,
          status: "error",
          lastError: "Erreur technique pendant la lecture automatique.",
          nextSyncAt: nextSyncAfter(now, true, c.syncIntervalHours, failures),
        })
        // Déconnectée ou reliée autrement pendant la lecture : la personne a le dernier mot (C12-017).
        .where(connexionInchangee(c));
    }
  }
  return { ok, failed };
}
