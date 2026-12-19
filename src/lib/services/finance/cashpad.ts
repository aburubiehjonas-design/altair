/**
 * Caisse Cashpad branchée (v0.634.11, demande du porteur du 19/12/2026). Chaque restaurant saisit, établissement par
 * établissement, les accès que Cashpad lui donne (Réglages › Connexions) ; ALTAIR lit ensuite tout seul chaque clôture
 * et l'enregistre dans les ventes, exactement comme un fichier importé. Les autres modules lisent déjà ces ventes :
 * planning et masse salariale (% du CA), stocks (consommation théorique par fiche technique), serveurs, bénéfice,
 * Finance. Rien n'est jamais écrit chez Cashpad, et l'accès n'est jamais simulé : tant qu'un vrai appel n'a pas répondu,
 * l'écran dit « en attente ».
 */
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import {
  CASHPAD_PROVIDER,
  CashpadError,
  amountCandidates,
  fetchArchive,
  fetchLive,
  listClosures,
  normalizeBaseUrl,
  toEuros,
  validEmail,
  validInstallationId,
  validToken,
  type AmountUnit,
  type CashpadAccess,
  type CashpadLive,
  type Fetcher,
} from "@/lib/cashpad/client";
import { archiveToCsv, parisDateTime } from "@/lib/cashpad/convert";
import { parseSalesImport } from "@/lib/imports/sales-format";
import { nextSyncAfter } from "@/lib/integrations/health";
import { addDays } from "@/lib/reservations/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { importParsedSales } from "@/lib/services/finance/sales";
import { Money, type Figure } from "@/lib/finance";
import { DomainError } from "@/lib/errors";

export { CASHPAD_PROVIDER, CashpadError };

/** Première lecture : les clôtures des 60 derniers jours seulement (l'historique plus ancien s'importe en fichier). */
export const FIRST_SYNC_DAYS = 60;
/** Clôtures lues au plus par passage : la suite au passage suivant (toutes les heures). */
export const CLOSURES_PER_RUN = 40;
const ISSUES_KEPT = 30;

export interface ClosureLog {
  sequentialId: number;
  day: string | null;
  tickets: number;
  totalTtc: string;
  /** imported = ventes enregistrées ; skipped = rien à importer ou déjà présent ; refused = refusée (raison). */
  result: "imported" | "skipped" | "refused";
  note: string | null;
}

export interface CashpadConfig {
  baseUrl: string;
  installationId: string;
  email: string;
  tokenHint: string;
  /** Personne qui a relié la caisse : auteur des ventes importées sans personne connectée. */
  connectedBy: string;
  savedAt: string;
  /** Unité des montants, confirmée par le restaurant sur un vrai chiffre ; null = pas encore confirmée (aucun import). */
  amountUnit: AmountUnit | null;
  /** Montant réel lu au test, pour la question « ce chiffre fait-il … € ? ». */
  sample: { label: string; raw: string } | null;
  /** Dernière clôture lue (curseur) ; null = jamais lu. */
  lastSequentialId: number | null;
  closures: ClosureLog[];
}

type Connection = typeof schema.integrationConnections.$inferSelect;
const IC = schema.integrationConnections;
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const cfgOf = (c: Connection | null) => (c?.publicConfig ?? {}) as Partial<CashpadConfig>;
const accessOf = (c: Connection): CashpadAccess => {
  const cfg = cfgOf(c);
  if (!c.secretEnc || !cfg.installationId || !cfg.email)
    throw new CashpadError("Cashpad n'est pas relié pour cet établissement.");
  return { baseUrl: cfg.baseUrl ?? "", installationId: cfg.installationId, email: cfg.email, token: open(c.secretEnc) };
};

async function connection(ctx: AccessContext, establishmentId: string, dbx: DB) {
  await requireEstablishment(ctx, establishmentId, dbx);
  const [c] = await dbx
    .select()
    .from(IC)
    .where(
      and(
        eq(IC.organizationId, ctx.organizationId),
        eq(IC.provider, CASHPAD_PROVIDER),
        eq(IC.establishmentId, establishmentId),
      ),
    );
  return c ?? null;
}

/** Réglages affichables : jamais la clé, seulement ses 4 derniers caractères. */
export async function getCashpadSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "sales.view");
  const c = await connection(ctx, establishmentId, dbx);
  const cfg = cfgOf(c);
  const linked = !!c?.secretEnc && c.status !== "disabled";
  return {
    status: c?.status ?? "not_configured",
    linked,
    baseUrl: cfg.baseUrl ?? null,
    installationId: cfg.installationId ?? null,
    email: cfg.email ?? null,
    tokenHint: cfg.tokenHint ?? null,
    savedAt: cfg.savedAt ?? null,
    amountUnit: cfg.amountUnit ?? null,
    sample: cfg.sample
      ? { label: cfg.sample.label, ...mapValues(amountCandidates(cfg.sample.raw), (d) => d.toFixed(2)) }
      : null,
    lastSyncAt: c?.lastSyncAt ?? null,
    lastError: c?.lastError ?? null,
    nextSyncAt: c?.nextSyncAt ?? null,
    closures: cfg.closures ?? [],
  };
}
const mapValues = <T, U>(o: Record<"eur" | "cents", T>, f: (v: T) => U) => ({ eur: f(o.eur), cents: f(o.cents) });

/**
 * Enregistre les accès Cashpad d'un établissement (clé chiffrée), puis les essaie aussitôt par un vrai appel.
 * Les ventes ne s'importent qu'après la confirmation de l'unité des montants (une seule fois).
 */
export async function saveCashpadAccess(
  ctx: AccessContext,
  establishmentId: string,
  input: { baseUrl: string; installationId: string; email: string; token: string },
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  assertPermission(ctx, "connect.manage");
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  const installationId = input.installationId.trim();
  const email = input.email.trim().toLowerCase();
  const existing = await connection(ctx, establishmentId, dbx);
  const keep = existing?.secretEnc && !input.token.trim();
  const token = input.token.trim();
  if (!validInstallationId(installationId))
    throw new CashpadError(
      "Identifiant d'installation invalide : copiez celui donné par Cashpad (lettres et chiffres).",
    );
  if (!validEmail(email)) throw new CashpadError("E-mail de l'accès API invalide.");
  if (!keep && !validToken(token))
    throw new CashpadError("Clé API Cashpad invalide : copiez-la en entier, sans espace.");
  if (!encryptionAvailable())
    throw new CashpadError("Chiffrement indisponible sur le serveur : enregistrement refusé.");
  const old = cfgOf(existing);
  // Autre installation : on repart de zéro (curseur, unité, journal).
  const same = old.installationId === installationId && old.baseUrl === baseUrl;
  const config: CashpadConfig = {
    baseUrl,
    installationId,
    email,
    tokenHint: keep ? (old.tokenHint ?? "") : token.slice(-4),
    connectedBy: ctx.userId,
    savedAt: parisDay(new Date()),
    amountUnit: same ? (old.amountUnit ?? null) : null,
    sample: same ? (old.sample ?? null) : null,
    lastSequentialId: same ? (old.lastSequentialId ?? null) : null,
    closures: same ? (old.closures ?? []) : [],
  };
  const values = {
    status: "pending_verification" as const,
    secretEnc: keep ? existing!.secretEnc : seal(token),
    lastError: null,
    consecutiveFailures: 0,
    autoSync: true,
    syncIntervalHours: 1,
    nextSyncAt: null,
    publicConfig: config,
  };
  await dbx.transaction(async (tx) => {
    if (existing) await tx.update(IC).set(values).where(eq(IC.id, existing.id));
    else
      await tx
        .insert(IC)
        .values({ organizationId: ctx.organizationId, establishmentId, provider: CASHPAD_PROVIDER, ...values });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "cashpad.configure",
      entityType: "integration",
      entityId: existing?.id ?? null,
      after: { establishmentId, baseUrl, installationId, tokenHint: config.tokenHint },
    });
  });
  return testCashpad(ctx, establishmentId, dbx, fetcher);
}

/**
 * Essai réel : liste des clôtures, puis lecture de la dernière (ou de la journée en cours) pour montrer un vrai montant
 * au restaurant. « Connecté » seulement quand Cashpad a répondu ET que l'unité est confirmée.
 */
export async function testCashpad(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<{ ok: boolean; error: string | null; closures: number; needsUnit: boolean }> {
  assertPermission(ctx, "connect.manage");
  const c = await connection(ctx, establishmentId, dbx);
  if (!c?.secretEnc) throw new CashpadError("Aucun accès Cashpad enregistré pour cet établissement.");
  const cfg = cfgOf(c);
  try {
    const access = accessOf(c);
    const list = await listClosures(access, null, fetcher);
    let sample: CashpadConfig["sample"] = null;
    const last = list[list.length - 1];
    if (last) {
      const a = await fetchArchive(access, last.sequentialId, fetcher);
      const day = parisDateTime(a.beginsAt ?? last.beginsAt)?.date;
      if (a.totalWithTaxes)
        sample = { label: `Clôture n° ${last.sequentialId}${day ? ` du ${frDay(day)}` : ""}`, raw: a.totalWithTaxes };
    }
    if (!sample) {
      const live = await fetchLive(access, fetcher);
      if (live?.totalWithTaxes) sample = { label: "Ventes d'aujourd'hui (journée en cours)", raw: live.totalWithTaxes };
    }
    const needsUnit = !cfg.amountUnit;
    await dbx
      .update(IC)
      .set({
        status: needsUnit ? "pending_verification" : "connected",
        lastError: null,
        consecutiveFailures: 0,
        nextSyncAt: needsUnit ? null : new Date(),
        publicConfig: { ...cfg, sample: sample ?? cfg.sample ?? null },
      })
      .where(and(eq(IC.id, c.id), eq(IC.organizationId, ctx.organizationId)));
    return { ok: true, error: null, closures: list.length, needsUnit };
  } catch (e) {
    if (!(e instanceof DomainError)) throw e;
    await dbx
      .update(IC)
      .set({ status: "error", lastError: e.message })
      .where(and(eq(IC.id, c.id), eq(IC.organizationId, ctx.organizationId)));
    return { ok: false, error: e.message, closures: 0, needsUnit: !cfg.amountUnit };
  }
}
const frDay = (iso: string) => iso.split("-").reverse().join("/");

/**
 * Le restaurant confirme une fois le montant réel montré (ex. « 1 234,50 € » et non « 12,35 € ») : ALTAIR sait alors
 * lire tous les montants de sa caisse, et les ventes commencent à arriver.
 */
export async function confirmCashpadUnit(
  ctx: AccessContext,
  establishmentId: string,
  unit: AmountUnit,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "connect.manage");
  if (unit !== "eur" && unit !== "cents") throw new CashpadError("Choix inconnu.");
  const c = await connection(ctx, establishmentId, dbx);
  if (!c?.secretEnc) throw new CashpadError("Aucun accès Cashpad enregistré pour cet établissement.");
  const cfg = cfgOf(c);
  if (!cfg.sample) throw new CashpadError("Testez d'abord l'accès : ALTAIR doit lire un vrai montant chez Cashpad.");
  await dbx.transaction(async (tx) => {
    await tx
      .update(IC)
      .set({
        status: c.status === "error" ? "error" : "connected",
        nextSyncAt: new Date(),
        publicConfig: { ...cfg, amountUnit: unit },
      })
      .where(and(eq(IC.id, c.id), eq(IC.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "cashpad.amount_unit",
      entityType: "integration",
      entityId: c.id,
      before: { amountUnit: cfg.amountUnit ?? null },
      after: { establishmentId, amountUnit: unit, sample: cfg.sample },
    });
  });
}

/** Lecture manuelle (bouton « Lire Cashpad maintenant »). */
export async function syncCashpad(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb, fetcher?: Fetcher) {
  assertPermission(ctx, "sales.import");
  const c = await connection(ctx, establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled")
    throw new CashpadError("Cashpad n'est pas relié pour cet établissement.");
  return runCashpadSync(c, { userId: ctx.userId, trigger: "manual" }, dbx, fetcher);
}

const RUNNING = new Set<string>();

export interface CashpadSyncResult {
  closures: number;
  imported: number;
  tickets: number;
  refused: number;
  error: string | null;
}

/**
 * Lecture d'une connexion chargée (manuelle ou planificateur). Chaque clôture devient un lot de ventes « Caisse
 * Cashpad » qui passe par tous les contrôles d'un import : un ticket déjà importé (fichier ou caisse) n'est jamais
 * compté deux fois, un mois clôturé n'est jamais modifié.
 */
export async function runCashpadSync(
  c: Connection,
  by: { userId: string | null; trigger: "manual" | "auto" },
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
  now: Date = new Date(),
): Promise<CashpadSyncResult> {
  if (!c.secretEnc || !c.establishmentId || c.provider !== CASHPAD_PROVIDER)
    throw new CashpadError("Cashpad n'est pas relié pour cet établissement.");
  if (RUNNING.has(c.id)) {
    if (by.trigger === "manual")
      throw new CashpadError("Une lecture Cashpad est déjà en cours : rechargez la page dans une minute.");
    return { closures: 0, imported: 0, tickets: 0, refused: 0, error: null };
  }
  RUNNING.add(c.id);
  try {
    return await runLocked(c, by, dbx, fetcher, now);
  } finally {
    RUNNING.delete(c.id);
  }
}

async function runLocked(
  c: Connection,
  by: { userId: string | null; trigger: "manual" | "auto" },
  dbx: DB,
  fetcher: Fetcher | undefined,
  now: Date,
): Promise<CashpadSyncResult> {
  const establishmentId = c.establishmentId!;
  const cfg = cfgOf(c);
  const res: CashpadSyncResult = { closures: 0, imported: 0, tickets: 0, refused: 0, error: null };
  const logs: ClosureLog[] = [];
  let cursor = cfg.lastSequentialId ?? null;
  const author = by.userId ?? cfg.connectedBy ?? null;
  if (!cfg.amountUnit) res.error = "Confirmez d'abord le montant montré par ALTAIR (une seule fois).";
  else if (!author) res.error = "Reliez à nouveau Cashpad : la personne qui l'avait relié n'a plus d'accès.";
  else {
    try {
      const access = accessOf(c);
      const today = parisDay(now);
      let list = await listClosures(access, cursor, fetcher);
      if (cursor === null) {
        const from = addDays(today, -FIRST_SYNC_DAYS);
        list = list.filter((x) => (parisDateTime(x.beginsAt)?.date ?? today) >= from);
      }
      for (const cl of list.slice(0, CLOSURES_PER_RUN)) {
        const a = await fetchArchive(access, cl.sequentialId, fetcher);
        const conv = archiveToCsv(a, cfg.amountUnit);
        const day = parisDateTime(a.beginsAt ?? cl.beginsAt)?.date ?? null;
        const log: ClosureLog = {
          sequentialId: cl.sequentialId,
          day,
          tickets: conv.tickets,
          totalTtc: conv.totalTtc.toFixed(2),
          result: "skipped",
          note: null,
        };
        const notes: string[] = [];
        if (conv.cancelled) notes.push(`${conv.cancelled} ticket(s) annulé(s) ignoré(s)`);
        if (conv.summarized) notes.push(`${conv.summarized} ticket(s) sans détail des produits`);
        if (conv.refused.length) notes.push(...conv.refused.slice(0, 5));
        res.refused += conv.refused.length;
        if (conv.csv) {
          const parsed = parseSalesImport(conv.csv, { today, format: "v2" });
          if (parsed.errors.length) {
            log.result = "refused";
            notes.unshift(`Contrôle des ventes : ${parsed.errors[0]!.message}`);
          } else {
            try {
              const out = await importParsedSales(
                {
                  organizationId: c.organizationId,
                  establishmentId,
                  userId: author,
                  fileName: `Cashpad clôture n° ${cl.sequentialId}${day ? ` du ${frDay(day)}` : ""}`,
                  source: CASHPAD_PROVIDER,
                },
                parsed,
                dbx,
              );
              if (out.ok) {
                log.result = "imported";
                res.imported++;
                res.tickets += conv.tickets;
              } else {
                log.result = "skipped";
                notes.unshift(`Déjà dans ALTAIR : ${out.errors[0]?.message ?? "ventes déjà importées"}`);
              }
            } catch (e) {
              if (!(e instanceof DomainError)) throw e;
              log.result = "refused";
              notes.unshift(e.message);
            }
          }
        } else notes.unshift("Aucune vente dans cette clôture.");
        log.note = notes.join(" · ").slice(0, 500) || null;
        logs.push(log);
        cursor = cl.sequentialId;
        res.closures++;
      }
    } catch (e) {
      if (!(e instanceof DomainError)) throw e;
      res.error = e.message;
    }
  }
  const okAny = !res.error;
  const failures = okAny ? 0 : c.consecutiveFailures + 1;
  const finished = new Date();
  await dbx.transaction(async (tx) => {
    const [fresh] = await tx.select({ cfg: IC.publicConfig }).from(IC).where(eq(IC.id, c.id));
    const cur = (fresh?.cfg ?? c.publicConfig) as Partial<CashpadConfig>;
    await tx
      .update(IC)
      .set({
        publicConfig: {
          ...cur,
          lastSequentialId: cursor,
          closures: [...logs.reverse(), ...(cur.closures ?? [])].slice(0, ISSUES_KEPT),
        },
        consecutiveFailures: failures,
        nextSyncAt: cfg.amountUnit ? nextSyncAfter(now, c.autoSync, c.syncIntervalHours, failures) : null,
        ...(okAny
          ? { lastSyncAt: finished, status: "connected" as const, lastError: null }
          : { status: "error" as const, lastError: res.error }),
      })
      .where(and(eq(IC.id, c.id), eq(IC.organizationId, c.organizationId)));
    await tx.insert(schema.integrationSyncRuns).values({
      organizationId: c.organizationId,
      establishmentId,
      provider: CASHPAD_PROVIDER,
      trigger: by.trigger,
      outcome: !okAny ? "error" : res.refused ? "partial" : "success",
      startedAt: now,
      finishedAt: finished,
      userId: by.userId,
      counts: { closures: res.closures, imported: res.imported, tickets: res.tickets },
      errors: res.error ? { cashpad: res.error } : res.refused ? { tickets: `${res.refused} ticket(s) refusé(s)` } : {},
    });
    await writeAudit(tx, {
      organizationId: c.organizationId,
      userId: by.userId,
      action: "cashpad.sync",
      entityType: "integration",
      entityId: c.id,
      after: { establishmentId, trigger: by.trigger, ...res, cursor },
    });
  });
  return res;
}

/** Journée en cours lue en direct (jamais enregistrée) : chiffres provisoires, tant que la journée n'est pas clôturée. */
export async function cashpadToday(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<{ figures: Figure[]; payments: Figure[]; error: string | null }> {
  assertPermission(ctx, "sales.view");
  const c = await connection(ctx, establishmentId, dbx);
  const cfg = cfgOf(c);
  if (!c?.secretEnc || c.status === "disabled") return { figures: [], payments: [], error: null };
  if (!cfg.amountUnit) return { figures: [], payments: [], error: "Montants pas encore confirmés." };
  try {
    const l = await fetchLive(accessOf(c), fetcher);
    if (!l) return { figures: [], payments: [], error: "Cashpad n'a renvoyé aucune donnée pour aujourd'hui." };
    return { ...liveFigures(l, cfg.amountUnit, now), error: null };
  } catch (e) {
    if (!(e instanceof DomainError)) throw e;
    return { figures: [], payments: [], error: e.message };
  }
}

/** Chiffres de la journée en cours, avec leur source et leur formule (statut « provisoire »). */
export function liveFigures(l: CashpadLive, unit: AmountUnit, now: Date): { figures: Figure[]; payments: Figure[] } {
  const day = parisDay(now);
  const base = {
    status: "provisional" as const,
    reliability: "medium" as const,
    sources: ["Caisse Cashpad, journée en cours (non clôturée)"],
    period: { from: day, to: day },
    lastSyncAt: now.toISOString(),
    computedAt: now.toISOString(),
    validation: "not_validated" as const,
    evidence: [],
    warnings: ["Journée non clôturée : le chiffre peut encore changer."],
    isDemo: false,
  };
  const eur = (v: string | null) => (v === null ? null : toEuros(v, unit).toFixed(2));
  const ttc = eur(l.totalWithTaxes);
  const avg = ttc !== null && l.receipts ? Money.of(ttc).amount.div(l.receipts).toDecimalPlaces(2).toFixed(2) : null;
  const perCover = ttc !== null && l.seats ? Money.of(ttc).amount.div(l.seats).toDecimalPlaces(2).toFixed(2) : null;
  const f = (key: string, label: string, value: string | null, unitF: Figure["unit"], formula: string): Figure => ({
    ...base,
    key,
    label,
    value,
    unit: unitF,
    formula,
    status: value === null ? "missing" : base.status,
    reliability: value === null ? "none" : base.reliability,
  });
  return {
    figures: [
      f("cashpad_live_ttc", "Ventes TTC", ttc, "EUR", "Total TTC de la journée en cours, lu chez Cashpad"),
      f(
        "cashpad_live_ht",
        "Ventes HT",
        eur(l.totalWithoutTaxes),
        "EUR",
        "Total HT de la journée en cours, lu chez Cashpad",
      ),
      f(
        "cashpad_live_tickets",
        "Tickets",
        l.receipts === null ? null : String(l.receipts),
        "count",
        "Nombre de tickets du jour",
      ),
      f("cashpad_live_covers", "Couverts", l.seats === null ? null : String(l.seats), "count", "Couverts du jour"),
      f("cashpad_live_avg", "Ticket moyen TTC", avg, "EUR", "Ventes TTC ÷ nombre de tickets"),
      f("cashpad_live_cover_avg", "Couvert moyen TTC", perCover, "EUR", "Ventes TTC ÷ nombre de couverts"),
    ],
    payments: l.payments.map((p, i) =>
      f(
        `cashpad_live_pay_${i}`,
        p.method,
        toEuros(p.amount, unit).toFixed(2),
        "EUR",
        `Encaissé en ${p.method} aujourd'hui`,
      ),
    ),
  };
}

/**
 * Déconnexion : clé effacée, lecture arrêtée, historique des lectures effacé. Les ventes déjà importées restent (ce sont
 * les ventes du restaurant) : elles se retirent une à une dans Ventes › Imports si besoin. Rien n'est supprimé chez Cashpad.
 */
export async function disconnectCashpad(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "connect.manage");
  const c = await connection(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    if (c)
      await tx
        .update(IC)
        .set({
          status: "disabled",
          secretEnc: null,
          lastError: null,
          lastSyncAt: null,
          autoSync: false,
          nextSyncAt: null,
          consecutiveFailures: 0,
          publicConfig: {},
        })
        .where(and(eq(IC.id, c.id), eq(IC.organizationId, ctx.organizationId)));
    const runs = await tx
      .delete(schema.integrationSyncRuns)
      .where(
        and(
          eq(schema.integrationSyncRuns.organizationId, ctx.organizationId),
          eq(schema.integrationSyncRuns.provider, CASHPAD_PROVIDER),
          eq(schema.integrationSyncRuns.establishmentId, establishmentId),
        ),
      )
      .returning({ id: schema.integrationSyncRuns.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "cashpad.disconnect",
      entityType: "integration",
      entityId: c?.id ?? null,
      after: { establishmentId, historyDeleted: runs.length },
    });
    return { recordsDeleted: 0, historyDeleted: runs.length };
  });
}
