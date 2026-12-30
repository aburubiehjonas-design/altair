/**
 * Caisse Cashpad branchée (v0.635.2, demande du porteur du 19/12/2026). Chaque restaurant saisit, établissement par
 * établissement, les accès que Cashpad lui donne (Réglages › Connexions) ; ALTAIR lit ensuite tout seul chaque clôture
 * et l'enregistre dans les ventes, exactement comme un fichier importé. Les autres modules lisent déjà ces ventes :
 * planning et masse salariale (% du CA), stocks (consommation théorique par fiche technique), serveurs, bénéfice,
 * Finance. Rien n'est jamais écrit chez Cashpad, et l'accès n'est jamais simulé : tant qu'un vrai appel n'a pas répondu,
 * l'écran dit « en attente ».
 */
import { jourParis } from "@/lib/format/date-heure";
import { noticeDisconnected } from "@/lib/services/account/owner-notices";
import { pluriel } from "@/lib/format/pluriel";
import { and, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { jsonSur } from "@/lib/db/json-sur";
import { siLibre } from "@/lib/db/verrou";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import {
  CASHPAD_PROVIDER,
  CashpadError,
  fetchArchive,
  fetchLive,
  listClosures,
  normalizeBaseUrl,
  toEuros,
  validEmail,
  validInstallationId,
  validToken,
  type CashpadAccess,
  type CashpadLive,
  type CashpadClosure,
  type Fetcher,
} from "@/lib/cashpad/client";
import { archiveToCsv, cashpadRef, parisDateTime, ticketKey } from "@/lib/cashpad/convert";
import { parEtapes } from "@/lib/imports/par-etapes";
import { etapesSalesImport } from "@/lib/imports/sales-format";
import { nextSyncAfter, pannePassagere } from "@/lib/integrations/health";
import { addDays } from "@/lib/reservations/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { connexionInchangee, connexionTenue } from "@/lib/services/core/sync-journal";
import { requireEstablishment } from "@/lib/services/core/scope";
import { importParsedSales } from "@/lib/services/finance/sales";
import { Money, type Figure } from "@/lib/finance";
import { DomainError } from "@/lib/errors";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";

export { CASHPAD_PROVIDER, CashpadError };

/** Première lecture : les clôtures des 60 derniers jours (plus loin si la caisse avait déjà été reliée, C07-279). */
export const FIRST_SYNC_DAYS = 60;
/** Clôtures lues au plus par passage : la suite au passage suivant (toutes les heures). */
export const CLOSURES_PER_RUN = 40;
const ISSUES_KEPT = 30;
/** Clôtures refusées gardées en plus des dernières, jusqu'à ce qu'elles soient relues. */
const PENDING_KEPT = 100;
/** Clôtures refusées relues toutes seules, au plus, à chaque passage (une fois par jour chacune). */
const RETRIES_PER_RUN = 5;

export interface ClosureLog {
  sequentialId: number;
  day: string | null;
  tickets: number;
  totalTtc: string;
  /** imported = ventes enregistrées ; skipped = rien à importer ou déjà présent ; refused = refusée (raison). */
  result: "imported" | "skipped" | "refused";
  note: string | null;
  /** Tickets de la clôture qui ne sont pas dans les ventes. */
  missed?: number;
  /** Jour (Paris) de la dernière lecture. */
  triedAt?: string;
}

/** Clôture à relire : refusée en entier, ou dont un ticket au moins manque dans les ventes. */
export const closurePending = (l: Pick<ClosureLog, "result" | "missed">) => l.result === "refused" || !!l.missed;

export interface CashpadConfig {
  baseUrl: string;
  installationId: string;
  email: string;
  tokenHint: string;
  /** Personne qui a relié la caisse : auteur des ventes importées sans personne connectée. */
  connectedBy: string;
  savedAt: string;
  /**
   * Ancienne unité confirmée à la main (v0.635.2 à v0.798) : ignorée depuis la v0.799.0, la documentation officielle
   * de Cashpad fixant les montants à × 1 000.
   */
  amountUnit?: unknown;
  /** Montant réel lu au test (× 1 000), montré au restaurant pour vérification. */
  sample: { label: string; raw: string } | null;
  /** Dernière clôture lue (curseur) ; null = jamais lu. */
  lastSequentialId: number | null;
  closures: ClosureLog[];
}

type Connection = typeof schema.integrationConnections.$inferSelect;
const IC = schema.integrationConnections;
const parisDay = (d: Date) => jourParis(d);
const cfgOf = (c: Connection | null) => (c?.publicConfig ?? {}) as Partial<CashpadConfig>;
const accessOf = (c: Connection): CashpadAccess => {
  const cfg = cfgOf(c);
  if (!c.secretEnc || !cfg.installationId || !cfg.email)
    throw new CashpadError("Cashpad n'est pas relié pour cet établissement.");
  let token: string;
  try {
    token = open(c.secretEnc);
  } catch (e) {
    console.error("[cashpad] clé enregistrée illisible", (e as Error).message);
    throw new CashpadError("Accès Cashpad enregistré illisible par ALTAIR : reliez la caisse de nouveau.");
  }
  return { baseUrl: cfg.baseUrl ?? "", installationId: cfg.installationId, email: cfg.email, token };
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

const CLOSURE_FILE = /^Cashpad clôture n° (\d+)(?: |$)/;
/** Clôtures dont l'import a été annulé dans Ventes › Import, sans autre lot depuis : elles peuvent être relues. */
async function revertedClosures(ctx: AccessContext, establishmentId: string, logs: ClosureLog[], dbx: DB) {
  const days = logs.flatMap((l) => (l.day ? [l.day] : []));
  if (!days.length) return new Set<number>();
  const B = schema.salesImportBatches;
  const rows = await dbx
    .select({ file: B.fileName, status: B.status })
    .from(B)
    .where(
      and(
        eq(B.organizationId, ctx.organizationId),
        eq(B.establishmentId, establishmentId),
        eq(B.source, CASHPAD_PROVIDER),
        inArray(B.periodFrom, [...new Set(days)]),
      ),
    );
  const ids = (done: boolean) =>
    rows.flatMap((r) => ((r.status === "completed") === done ? [Number(CLOSURE_FILE.exec(r.file)?.[1])] : []));
  const present = new Set(ids(true));
  return new Set(ids(false).filter((n) => !present.has(n)));
}

/** Réglages affichables : jamais la clé, seulement ses 4 derniers caractères. */
export async function getCashpadSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "sales.view");
  const c = await connection(ctx, establishmentId, dbx);
  const cfg = cfgOf(c);
  const linked = !!c?.secretEnc && c.status !== "disabled";
  const reverted = await revertedClosures(ctx, establishmentId, cfg.closures ?? [], dbx);
  return {
    status: c?.status ?? "not_configured",
    linked,
    baseUrl: cfg.baseUrl ?? null,
    installationId: cfg.installationId ?? null,
    email: cfg.email ?? null,
    tokenHint: cfg.tokenHint ?? null,
    savedAt: cfg.savedAt ?? null,
    sample: cfg.sample ? { label: cfg.sample.label, eur: toEuros(cfg.sample.raw).toFixed(2) } : null,
    lastSyncAt: c?.lastSyncAt ?? null,
    lastError: c?.lastError ?? null,
    nextSyncAt: c?.nextSyncAt ?? null,
    closures: (cfg.closures ?? []).map((l) => ({
      ...l,
      absent: l.result === "imported" && reverted.has(l.sequentialId),
    })),
  };
}

/**
 * Enregistre les accès Cashpad d'un établissement (clé chiffrée), puis les essaie aussitôt par un vrai appel.
 * Dès que Cashpad répond, les ventes arrivent (montants lus × 1 000, selon la documentation officielle de Cashpad).
 */
export const saveCashpadAccess = recommenceSiDoublon(saveCashpadAccessUneFois);
async function saveCashpadAccessUneFois(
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
    throw new CashpadError(
      "Rien n'a été enregistré : la protection des mots de passe est arrêtée. Prévenez ALTAIR depuis l'aide.",
    );
  // Une installation = une caisse = un restaurant, comme pour Pennylane : reliée deux fois, ses ventes comptaient double (C07-216).
  // Caisse en erreur qui a déjà lu des ventes : ALTAIR la réessaie seul, elle reprendrait en double (C07-234).
  const [twin] = await dbx
    .select({ name: schema.establishments.name })
    .from(IC)
    .innerJoin(schema.establishments, eq(schema.establishments.id, IC.establishmentId))
    .where(
      and(
        eq(IC.organizationId, ctx.organizationId),
        eq(IC.provider, CASHPAD_PROVIDER),
        ne(IC.establishmentId, establishmentId),
        isNotNull(IC.secretEnc),
        or(eq(IC.status, "connected"), isNotNull(IC.lastSyncAt)),
        sql`${IC.publicConfig}->>'installationId' = ${installationId}`,
        sql`${IC.publicConfig}->>'baseUrl' = ${baseUrl}`,
      ),
    )
    .limit(1);
  if (twin)
    throw new CashpadError(
      `Cette caisse est déjà reliée à « ${twin.name} ». Déconnectez-la d'abord là-bas : sinon ses ventes seraient comptées deux fois.`,
    );
  // Une faute de frappe ne coupe pas une caisse qui marche (C07-044) : les nouveaux accès sont essayés avant de remplacer.
  if (existing?.secretEnc && existing.status === "connected") {
    try {
      await listClosures(
        { baseUrl, installationId, email, token: keep ? open(existing.secretEnc) : token },
        null,
        fetcher,
      );
    } catch (e) {
      if (!(e instanceof DomainError)) throw e;
      throw new CashpadError(`Rien n'a changé, la caisse reste reliée avec les anciens accès. ${e.message}`);
    }
  }
  // Autre installation : on repart de zéro (curseur, unité, journal).
  const meme = (c: Partial<CashpadConfig>) => c.installationId === installationId && c.baseUrl === baseUrl;
  const configDepuis = (old: Partial<CashpadConfig>): CashpadConfig => ({
    baseUrl,
    installationId,
    email,
    tokenHint: keep ? (old.tokenHint ?? "") : token.slice(-4),
    connectedBy: ctx.userId,
    savedAt: parisDay(new Date()),
    sample: (meme(old) ? old.sample : null) ?? null,
    lastSequentialId: (meme(old) ? old.lastSequentialId : null) ?? null,
    closures: (meme(old) ? old.closures : null) ?? [],
  });
  const acces = {
    status: "pending_verification" as const,
    secretEnc: keep ? existing!.secretEnc : seal(token),
    lastError: null,
    consecutiveFailures: 0,
    autoSync: true,
    syncIntervalHours: 1,
    nextSyncAt: null,
  };
  const same = await dbx.transaction(async (tx) => {
    // Relu une fois tenu (C12-392) : un collègue a pu déconnecter la caisse ou changer sa clé pendant l'essai, l'ancienne clé ne
    // revient pas ; les clôtures lues entre-temps restent au journal.
    const [enPlace] = existing
      ? await tx
          .select()
          .from(IC)
          .where(and(eq(IC.id, existing.id), eq(IC.organizationId, ctx.organizationId)))
          .for("update")
      : [];
    if (keep && enPlace?.secretEnc !== existing!.secretEnc)
      throw new CashpadError(
        "Quelqu'un vient de changer ou de retirer cet accès : rechargez la page, puis recommencez.",
      );
    const lu = cfgOf(enPlace ?? null);
    const config = configDepuis(lu);
    const values = { ...acces, publicConfig: config };
    if (enPlace) await tx.update(IC).set(values).where(eq(IC.id, enPlace.id));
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
    return meme(lu);
  });
  const tested = await testCashpad(ctx, establishmentId, dbx, fetcher);
  return { ...tested, anciennes: same ? 0 : await importedClosures(ctx, establishmentId, dbx) };
}

/** Clôtures déjà dans les ventes, venues d'une autre caisse que celle qu'on vient de relier (C07-216). */
async function importedClosures(ctx: AccessContext, establishmentId: string, dbx: DB) {
  const B = schema.salesImportBatches;
  return dbx.$count(
    B,
    and(
      eq(B.organizationId, ctx.organizationId),
      eq(B.establishmentId, establishmentId),
      eq(B.source, CASHPAD_PROVIDER),
      eq(B.status, "completed"),
    ),
  );
}

/**
 * Essai réel : liste des clôtures, puis lecture de la dernière (ou de la journée en cours) pour montrer un vrai montant
 * au restaurant (pour vérification). « Connecté » dès que Cashpad a répondu.
 */
export async function testCashpad(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<{ ok: boolean; error: string | null; closures: number; sample: string | null }> {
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
    await dbx
      .update(IC)
      .set({
        status: "connected",
        lastError: null,
        consecutiveFailures: 0,
        nextSyncAt: new Date(),
        // Seul l'exemple change : une lecture en cours garde sa dernière clôture et son journal (C19-060).
        ...(sample ? { publicConfig: sql`${IC.publicConfig} || ${jsonSur({ sample })}::jsonb` } : {}),
      })
      .where(connexionInchangee(c));
    const shown = sample ?? cfg.sample ?? null;
    return {
      ok: true,
      error: null,
      closures: list.length,
      sample: shown ? `${shown.label} : ${toEuros(shown.raw).toFixed(2).replace(".", ",")} € TTC` : null,
    };
  } catch (e) {
    if (!(e instanceof DomainError)) throw e;
    // Cashpad en panne une minute : la caisse reliée le reste, la lecture automatique continue (C07-052).
    if (!(c.status === "connected" && e instanceof CashpadError && pannePassagere(e.status)))
      await dbx.update(IC).set({ status: "error", lastError: e.message }).where(connexionInchangee(c));
    return { ok: false, error: e.message, closures: 0, sample: null };
  }
}
const frDay = (iso: string) => iso.split("-").reverse().join("/");

/** Lecture manuelle (bouton « Lire Cashpad maintenant »). */
export async function syncCashpad(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb, fetcher?: Fetcher) {
  assertPermission(ctx, "sales.import");
  const c = await connection(ctx, establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled")
    throw new CashpadError("Cashpad n'est pas relié pour cet établissement.");
  return runCashpadSync(c, { userId: ctx.userId, trigger: "manual" }, dbx, fetcher);
}

/** Relit une clôture déjà lue (refusée, ou import annulé) : seuls les tickets absents des ventes sont ajoutés. */
export async function rereadClosure(
  ctx: AccessContext,
  establishmentId: string,
  sequentialId: number,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
) {
  assertPermission(ctx, "sales.import");
  const c = await connection(ctx, establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled")
    throw new CashpadError("Cashpad n'est pas relié pour cet établissement.");
  if (!cfgOf(c).closures?.some((l) => l.sequentialId === sequentialId))
    throw new CashpadError("Clôture introuvable dans les dernières lectures : rechargez la page.");
  return runCashpadSync(c, { userId: ctx.userId, trigger: "manual", only: sequentialId }, dbx, fetcher);
}

export interface CashpadSyncResult {
  closures: number;
  imported: number;
  tickets: number;
  refused: number;
  error: string | null;
}

interface SyncBy {
  userId: string | null;
  trigger: "manual" | "auto";
  /** Une seule clôture à relire (bouton « Relire ») : aucune nouvelle clôture n'est lue. */
  only?: number;
}

/**
 * Lecture d'une connexion chargée (manuelle ou planificateur). Chaque clôture devient un lot de ventes « Caisse
 * Cashpad » qui passe par tous les contrôles d'un import : un ticket déjà importé (fichier ou caisse) n'est jamais
 * compté deux fois, un mois clôturé n'est jamais modifié.
 */
export async function runCashpadSync(
  c: Connection,
  by: SyncBy,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
  now: Date = new Date(),
): Promise<CashpadSyncResult> {
  if (!c.secretEnc || !c.establishmentId || c.provider !== CASHPAD_PROVIDER)
    throw new CashpadError("Cashpad n'est pas relié pour cet établissement.");
  // Verrou en base, vu par toutes les copies du serveur (C12-003).
  const r = await siLibre(`cashpad:${c.id}`, () => runLocked(c, by, dbx, fetcher, now));
  if (r.pris) return r.valeur;
  if (by.trigger === "manual")
    throw new CashpadError("Une lecture Cashpad est déjà en cours : rechargez la page dans une minute.");
  return { closures: 0, imported: 0, tickets: 0, refused: 0, error: null };
}

/** Dernières clôtures lues, une ligne par clôture ; celles à relire restent, même anciennes. */
function mergeLogs(read: ClosureLog[], before: ClosureLog[]): ClosureLog[] {
  const byId = new Map([...before, ...read].map((l) => [l.sequentialId, l]));
  const all = [...byId.values()].sort((a, b) => b.sequentialId - a.sequentialId);
  const old = all.slice(ISSUES_KEPT).filter(closurePending).slice(0, PENDING_KEPT);
  return [...all.slice(0, ISSUES_KEPT), ...old];
}

/** Tickets de la clôture déjà dans les ventes, avec leur total TTC. */
async function knownTickets(c: Connection, establishmentId: string, refs: string[], dbx: DB) {
  const S = schema.salesEntries;
  const known = new Map<string, string>();
  for (let i = 0; i < refs.length; i += 1000)
    for (const x of await dbx
      .select({ date: S.businessDate, ref: S.ticketRef, ttc: sql<string>`sum(${S.amountTtc})::text` })
      .from(S)
      .where(
        and(
          eq(S.organizationId, c.organizationId),
          eq(S.establishmentId, establishmentId),
          inArray(S.ticketRef, refs.slice(i, i + 1000)),
        ),
      )
      .groupBy(S.businessDate, S.ticketRef))
      known.set(ticketKey(x.date, x.ref), x.ttc);
  return known;
}

/** Lit une clôture et ajoute aux ventes ses tickets qui n'y sont pas encore. */
async function readClosure(
  at: { c: Connection; establishmentId: string; author: string; access: CashpadAccess; today: string },
  cl: CashpadClosure,
  dbx: DB,
  fetcher?: Fetcher,
): Promise<{ log: ClosureLog; added: number } | null> {
  const base = { sequentialId: cl.sequentialId, triedAt: at.today };
  let a;
  try {
    a = await fetchArchive(at.access, cl.sequentialId, fetcher);
  } catch (e) {
    // C19-058 : Cashpad ne rend pas cette clôture-là ; les suivantes ne doivent pas l'attendre.
    if (!(e instanceof CashpadError) || e.status !== 400) throw e;
    const day = parisDateTime(cl.beginsAt)?.date ?? (cl.beginsAt || null);
    return { log: { ...base, day, tickets: 0, totalTtc: "0.00", result: "refused", note: e.message }, added: 0 };
  }
  // Caisse déconnectée ou reliée autrement pendant la lecture (C12-017) : plus aucune vente ajoutée.
  if (!(await dbx.$count(IC, connexionInchangee(at.c)))) return null;
  a.beginsAt ??= cl.beginsAt;
  const refs = [...new Set(a.receipts.map((r) => cashpadRef(r.ref)))];
  const conv = archiveToCsv(a, await knownTickets(at.c, at.establishmentId, refs, dbx));
  const day = parisDateTime(a.beginsAt)?.date ?? null;
  const notes: string[] = [];
  if (conv.cancelled) notes.push(`${pluriel(conv.cancelled, "ticket annulé ignoré")}`);
  if (conv.staff) notes.push(`${conv.staff} repas du personnel hors chiffre d'affaires`);
  if (conv.spread) notes.push(`${pluriel(conv.spread, "ticket")} avec formule ou remise répartie sur les plats`);
  if (conv.summarized) notes.push(`${pluriel(conv.summarized, "ticket")} sans détail des produits`);
  if (conv.unpaid)
    notes.push(`${pluriel(conv.unpaid, "ticket")} sans moyen de paiement (total des paiements différent)`);
  if (conv.refused.length) notes.push(...conv.refused.slice(0, 5));
  if (conv.refused.length > 5)
    notes.push(`et ${pluriel(conv.refused.length - 5, "autre ticket refusé", "autres tickets refusés")}`);
  let result: ClosureLog["result"] = "skipped";
  let added = 0;
  if (conv.csv) {
    const refuse = (why: string) => {
      result = "refused";
      notes.unshift(why);
    };
    const parsed = await parEtapes(etapesSalesImport(conv.csv, { today: at.today, format: "v2" }));
    if (parsed.errors.length) refuse(`Contrôle des ventes : ${parsed.errors[0]!.message}`);
    else {
      try {
        const out = await importParsedSales(
          {
            organizationId: at.c.organizationId,
            establishmentId: at.establishmentId,
            userId: at.author,
            fileName: `Cashpad clôture n° ${cl.sequentialId}${day ? ` du ${frDay(day)}` : ""}`,
            source: CASHPAD_PROVIDER,
          },
          parsed,
          dbx,
        );
        if (out.ok) {
          result = "imported";
          added = conv.tickets;
        } else refuse(out.errors[0]?.message ?? "Ventes refusées.");
      } catch (e) {
        if (!(e instanceof DomainError)) throw e;
        refuse(e.message);
      }
    }
  } else if (conv.known) notes.unshift("Déjà dans vos ventes");
  else if (conv.refused.length) result = "refused";
  else notes.unshift("Aucune vente dans cette clôture.");
  // Rapprochement avec le total de Cashpad : un écart se voit, il n'est jamais corrigé en silence.
  const read = conv.totalTtc.plus(conv.knownTtc);
  if (a.totalWithTaxes !== null && !conv.refused.length) {
    const official = toEuros(a.totalWithTaxes);
    if (!official.eq(read)) {
      notes.unshift(`Total Cashpad ${euro(official)}, tickets lus ${euro(read)}`);
      if (!a.receipts.length) result = "refused";
    }
  }
  const lost = conv.refused.length + (result === "refused" ? conv.tickets : 0);
  const inSales = result === "refused" ? conv.knownTtc : read;
  return {
    log: {
      ...base,
      day,
      tickets: conv.known + (result === "refused" ? 0 : conv.tickets),
      totalTtc: inSales.toFixed(2),
      result,
      note: notes.join(" · ").slice(0, 500) || null,
      ...(lost ? { missed: lost } : {}),
    },
    added,
  };
}
const euro = (v: { toFixed(n: number): string }) => `${v.toFixed(2).replace(".", ",")} €`;

/**
 * Dernier jour déjà venu de Cashpad. Caisse déconnectée plus de 60 jours puis reliée : la lecture repart de là, sinon les
 * semaines entre les deux manquaient aux ventes sans que rien ne le dise (C07-279).
 */
async function lastCashpadDay(organizationId: string, establishmentId: string, dbx: DB): Promise<string | null> {
  const B = schema.salesImportBatches;
  const [b] = await dbx
    .select({ day: sql<string | null>`max(${B.periodTo})::text` })
    .from(B)
    .where(
      and(
        eq(B.organizationId, organizationId),
        eq(B.establishmentId, establishmentId),
        eq(B.source, CASHPAD_PROVIDER),
        eq(B.status, "completed"),
      ),
    );
  return b?.day ?? null;
}

async function runLocked(
  c: Connection,
  by: SyncBy,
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
  if (!author) res.error = "Reliez à nouveau Cashpad : la personne qui l'avait relié n'a plus d'accès.";
  else {
    try {
      const access = accessOf(c);
      const today = parisDay(now);
      let list = by.only === undefined ? await listClosures(access, cursor, fetcher) : [];
      if (cursor === null) {
        const recent = addDays(today, -FIRST_SYNC_DAYS);
        const reprise = await lastCashpadDay(c.organizationId, establishmentId, dbx);
        const from = reprise && reprise < recent ? reprise : recent;
        list = list.filter((x) => (parisDateTime(x.beginsAt)?.date ?? today) >= from);
      }
      const read = async (cl: CashpadClosure) => {
        const r = await readClosure({ c, establishmentId, author, access, today }, cl, dbx, fetcher);
        if (!r) return null;
        logs.push(r.log);
        if (r.log.result === "imported") {
          res.imported++;
          res.tickets += r.added;
        }
        return r.log;
      };
      for (const cl of list.slice(0, CLOSURES_PER_RUN)) {
        const log = await read(cl);
        if (!log) break;
        res.refused += log.missed ?? 0;
        cursor = cl.sequentialId;
        res.closures++;
      }
      // C19-057 : une clôture refusée (mois clôturé, ticket illisible) n'était jamais relue, ses ventes restaient absentes.
      const again = (cfg.closures ?? []).filter((l) =>
        by.only !== undefined
          ? l.sequentialId === by.only
          : closurePending(l) && l.triedAt !== today && (!l.day || l.day >= addDays(today, -FIRST_SYNC_DAYS)),
      );
      for (const l of again.slice(0, RETRIES_PER_RUN)) {
        const log = await read({ sequentialId: l.sequentialId, beginsAt: l.day, endsAt: null });
        if (!log) break;
        if (by.only !== undefined) res.refused += log.missed ?? 0;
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
    const fresh = await connexionTenue(tx, c);
    if (!fresh) return;
    const cur = fresh.publicConfig as Partial<CashpadConfig>;
    await tx
      .update(IC)
      .set({
        publicConfig: {
          ...cur,
          lastSequentialId: cursor,
          closures: mergeLogs(logs, cur.closures ?? []),
        },
        consecutiveFailures: failures,
        nextSyncAt: nextSyncAfter(now, c.autoSync, c.syncIntervalHours, failures),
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
      errors: res.error
        ? { cashpad: res.error }
        : res.refused
          ? { tickets: `${pluriel(res.refused, "ticket refusé")}` }
          : {},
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
  if (!c?.secretEnc || c.status === "disabled") return { figures: [], payments: [], error: null };
  try {
    const l = await fetchLive(accessOf(c), fetcher);
    if (!l) return { figures: [], payments: [], error: "Cashpad n'a renvoyé aucune donnée pour aujourd'hui." };
    return { ...liveFigures(l, now), error: null };
  } catch (e) {
    if (!(e instanceof DomainError)) throw e;
    return { figures: [], payments: [], error: e.message };
  }
}

/** Chiffres de la journée en cours, avec leur source et leur formule (statut « provisoire »). */
export function liveFigures(l: CashpadLive, now: Date): { figures: Figure[]; payments: Figure[] } {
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
  const eur = (v: string | null) => (v === null ? null : toEuros(v).toFixed(2));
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
      f(`cashpad_live_pay_${i}`, p.method, toEuros(p.amount).toFixed(2), "EUR", `Encaissé en ${p.method} aujourd'hui`),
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
    if (c?.secretEnc) await noticeDisconnected(tx, ctx, "cashpad", establishmentId);
    return { recordsDeleted: 0, historyDeleted: runs.length };
  });
}
