/**
 * Veille RappelConso (v0.172) : copie quotidienne des rappels « alimentation » publiés par l'État, puis croisement avec les
 * produits de chaque établissement (codes-barres du catalogue, lots en stock, étiquettes photographiées à la réception).
 * Un produit concerné ouvre une action corrective HACCP (source « rappel_produit », une seule par rappel et par établissement)
 * et prévient les responsables HACCP. Rien n'est jamais retiré du stock automatiquement : la décision reste à l'équipe.
 *
 * Réseau : API publique sans clé (data.economie.gouv.fr). Jamais appelée pendant les tests sans lecture simulée fournie.
 */
import { phraseTapee } from "@/lib/haccp/phrase-tapee";
import { groupBy, pushTo } from "@/lib/cache/memo";
import { appelExterne } from "@/lib/http/appel-externe";
import { chacun } from "@/lib/ops/chacun";
import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { contient, contientMots } from "@/lib/db/contient";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  recalledLotsNotCited,
  recalledLotsSince,
  RAPPELCONSO_API,
  STRENGTH_LABEL,
  STRENGTH_RANK,
  strengthOfTitle,
  croisementDe,
  memeProduit,
  normalizeGtin,
  parseRecall,
  type RawRecall,
  type RecallMatch,
  type RecallProduct,
} from "@/lib/haccp/recalls";
import { HaccpError } from "@/lib/haccp/errors";
import { lireGs1 } from "@/lib/stock/gs1";
import { souffleur } from "@/lib/web/souffleur";
import { pluriel } from "@/lib/format/pluriel";
import { lotPattern } from "@/lib/haccp/lot-number";
import { openCorrectiveActionTx, parisDay } from "@/lib/services/haccp/haccp-corrective-commun";
import { organisationOuverte } from "@/lib/services/core/access";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { requireEstablishment } from "@/lib/services/core/scope";

type Fetch = typeof fetch;
const RC = schema.productRecalls,
  CA = schema.haccpCorrectiveActions;
const SOURCE = "rappelconso";
const UA = { "User-Agent": "ALTAIR-restaurant-os (veille RappelConso)", Accept: "application/json" };
/** Fenêtre de croisement : rappels publiés depuis 90 jours (un produit reçu il y a plus longtemps a été consommé). */
export const MATCH_WINDOW_DAYS = 90;
/** Produits pris en compte : reçus, photographiés ou en stock depuis 120 jours. */
const PRODUCT_WINDOW_DAYS = 120;
/** Une recherche sur la page des rappels porte sur les fiches publiées depuis un an. */
const SEARCH_DAYS = 365;
const MIN_INTERVAL_MS = 20 * 3600_000;

async function markSource(dbx: DB, ok: boolean, rows: number | null, error: string | null, now: Date) {
  const t = schema.contextSources;
  await dbx
    .insert(t)
    .values({ source: SOURCE, lastAttemptAt: now, lastSuccessAt: ok ? now : null, lastError: error, rows })
    .onConflictDoUpdate({
      target: t.source,
      set: { lastAttemptAt: now, lastError: error, ...(ok ? { lastSuccessAt: now, rows } : {}) },
    });
}

/**
 * Lit les fiches publiées depuis `since` (AAAA-MM-JJ) et les enregistre (une fiche mise à jour remplace l'ancienne version).
 * Une fiche illisible n'empêche pas les suivantes (C13-232) ; la lecture se dit alors incomplète et reprend du même jour.
 */
export async function syncRecalls(fetchImpl: Fetch, dbx: DB, now: Date, since: string): Promise<number> {
  let saved = 0,
    unreadable = 0;
  for (let offset = 0; offset < 5000; offset += 100) {
    const q = new URLSearchParams({
      where: `categorie_produit="alimentation" and date_publication>=date'${since}'`,
      order_by: "date_publication desc",
      limit: "100",
      offset: String(offset),
    });
    const res = await fetchImpl(`${RAPPELCONSO_API}?${q}`, { headers: UA, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`RappelConso : HTTP ${res.status}`);
    const body = (await res.json()) as { total_count?: number; results?: RawRecall[] };
    for (const raw of body.results ?? []) {
      try {
        const r = parseRecall(raw);
        if (!r) continue;
        await dbx
          .insert(RC)
          .values({ ...r, fetchedAt: now })
          .onConflictDoUpdate({ target: RC.sourceId, set: { ...r, fetchedAt: now } });
        saved++;
      } catch (e) {
        unreadable++;
        console.error("[rappelconso] fiche", raw?.id, e);
      }
    }
    if (!body.results?.length || offset + 100 >= (body.total_count ?? 0)) break;
  }
  if (unreadable)
    throw new Error(
      `RappelConso : ${pluriel(unreadable, "fiche illisible", "fiches illisibles")}, les autres sont enregistrées.`,
    );
  return saved;
}

/** Produits d'un établissement à croiser : étiquettes photographiées, lots en stock, catalogue avec code-barres. */
export async function establishmentProducts(
  dbx: DB,
  organizationId: string,
  establishmentId: string,
  now: Date,
): Promise<RecallProduct[]> {
  const since = new Date(now.getTime() - PRODUCT_WINDOW_DAYS * 86_400_000);
  const sinceDay = since.toISOString().slice(0, 10);
  const I = schema.purchaseItems,
    T = schema.traceLabels,
    L = schema.stockExpiryLots,
    K = schema.kitchenLabels;
  const labels = await dbx
    .select({
      id: T.id,
      name: T.productLabel,
      brand: T.brand,
      // Étiquette de cuisine : c'est le lot du fournisseur qui peut être rappelé, pas le numéro attribué ici (C01-214).
      lot: sql<string | null>`CASE WHEN ${K.id} IS NULL THEN ${T.lotNumber} ELSE ${K.supplierLot} END`,
      when: T.takenAt,
      barcode: I.barcode,
    })
    .from(T)
    .leftJoin(I, eq(I.id, T.itemId))
    .leftJoin(
      K,
      and(eq(K.traceLabelId, T.id), eq(K.organizationId, organizationId), eq(K.establishmentId, establishmentId)),
    )
    .where(
      and(
        eq(T.organizationId, organizationId),
        eq(T.establishmentId, establishmentId),
        isNull(T.cancelledAt),
        gte(T.takenAt, since),
      ),
    );
  const lots = await dbx
    .select({
      id: L.id,
      name: I.name,
      lot: L.lotNumber,
      when: L.receivedOn,
      createdAt: L.createdAt,
      barcode: I.barcode,
    })
    .from(L)
    .innerJoin(I, eq(I.id, L.itemId))
    .where(
      and(
        eq(L.organizationId, organizationId),
        eq(L.establishmentId, establishmentId),
        // C01-308 : un lot clos « saisie erronée » (contrôle annulé, n° mal tapé) n'est jamais entré ici.
        or(isNull(L.closedAt), and(gte(L.receivedOn, sinceDay), sql`${L.closedReason} IS DISTINCT FROM 'erreur'`)),
      ),
    );
  // C01-026 : produits notés au contrôle de réception (nom, lot), même sans photo d'étiquette ni lot en stock.
  const RL = schema.receptionControlLines,
    R = schema.receptionControls;
  const received = await dbx
    .select({ id: RL.id, name: RL.label, lot: RL.lotNumber, when: R.receivedAt, barcode: I.barcode })
    .from(RL)
    .innerJoin(R, eq(R.id, RL.controlId))
    .leftJoin(I, eq(I.id, RL.itemId))
    .leftJoin(L, and(eq(L.id, RL.stockLotId), eq(L.organizationId, organizationId)))
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.establishmentId, establishmentId),
        isNull(R.cancelledAt),
        gte(R.receivedAt, since),
        // C01-307 : la ligne reliée au lot d'une commande garde son propre n° ; celui du stock est souvent vide.
        or(isNull(RL.stockLotId), and(isNotNull(RL.lotNumber), sql`${RL.lotNumber} IS DISTINCT FROM ${L.lotNumber}`)),
        or(isNotNull(RL.lotNumber), isNotNull(I.barcode)),
      ),
    );
  const items = await dbx
    .select({ id: I.id, name: I.name, barcode: I.barcode })
    .from(I)
    .where(and(eq(I.organizationId, organizationId), isNull(I.archivedAt), sql`${I.barcode} IS NOT NULL`));
  return [
    ...labels.map((l) => ({
      kind: "etiquette" as const,
      id: l.id,
      name: l.name,
      brand: l.brand,
      lot: l.lot,
      barcode: l.barcode,
      when: parisDay(new Date(l.when)),
      at: new Date(l.when),
    })),
    ...lots.map((l) => ({
      kind: "lot_stock" as const,
      id: l.id,
      name: l.name,
      lot: l.lot,
      barcode: l.barcode,
      when: l.when,
      at: l.createdAt,
    })),
    ...received.map((l) => ({
      kind: "reception" as const,
      id: l.id,
      name: l.name,
      lot: l.lot,
      barcode: l.barcode,
      when: parisDay(new Date(l.when)),
      at: new Date(l.when),
    })),
    ...items.map((i) => ({ kind: "produit" as const, id: i.id, name: i.name, barcode: i.barcode })),
  ];
}

const fmtDay = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });

function detailOf(r: typeof RC.$inferSelect, m: RecallMatch) {
  return [
    `${STRENGTH_LABEL[m.strength]} : ${m.reasons.join(" ; ")}.`,
    r.reason ? `Motif : ${phraseTapee(r.reason)}` : null,
    r.risks ? `Risque : ${phraseTapee(r.risks)}` : null,
    "À faire : vérifier le stock (réserve, chambre froide, préparations), isoler et ne pas servir le produit concerné, noter le lot, contacter le fournisseur.",
    r.ficheUrl ? `Fiche officielle : ${r.ficheUrl}` : null,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Croise les rappels récents avec chaque établissement (toutes organisations, planificateur) : ouvre une action corrective
 * par rappel et par établissement concerné, et prévient les responsables HACCP. Idempotent (clé de déduplication). Un
 * nouvel écart ne s'ouvre que pour un lot rappelé arrivé après la clôture (C01-167), un lot jamais cité ou un
 * rapprochement devenu plus sûr (C01-292).
 */
export async function matchRecallsForAll(
  now = new Date(),
  dbx: DB = defaultDb,
  only?: { organizationId: string; establishmentId?: string },
) {
  const recent = await dbx
    .select()
    .from(RC)
    .where(gte(RC.publishedAt, new Date(now.getTime() - MATCH_WINDOW_DAYS * 86_400_000)));
  const ests = await dbx
    .select({
      id: schema.establishments.id,
      org: schema.establishments.organizationId,
      name: schema.establishments.name,
    })
    .from(schema.establishments)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.establishments.organizationId))
    .where(
      only
        ? and(
            eq(schema.establishments.organizationId, only.organizationId),
            only.establishmentId ? eq(schema.establishments.id, only.establishmentId) : undefined,
          )
        : // Accès arrêté ou société suspendue : l'écart s'ouvrait sans que personne soit prévenu, ni plus tard (C16-162).
          organisationOuverte(schema.establishments.organizationId),
    );
  let opened = 0;
  // Beaucoup de fiches et d'étiquettes : la main est rendue aux pages en cours de route.
  const souffler = souffleur(3);
  if (!recent.length) return { opened, checked: 0 };
  const croiser = async (e: (typeof ests)[number]) => {
    const products = await establishmentProducts(dbx, e.org, e.id, now);
    if (!products.length) return;
    const croisement = croisementDe(products);
    // Écarts déjà ouverts ici, lus une fois : une lecture par rappel concerné, à chaque passe (C10-168).
    const ecarts = groupBy(
      await dbx
        .select({ sourceId: CA.sourceId, closedAt: CA.closedAt, title: CA.title, detail: CA.detail })
        .from(CA)
        .where(and(eq(CA.organizationId, e.org), eq(CA.establishmentId, e.id), eq(CA.source, "rappel_produit"))),
      (a) => a.sourceId ?? "",
    );
    for (const r of recent) {
      await souffler();
      const m = croisement(r);
      if (!m) continue;
      const base = `rappel:${r.id}:${e.id}`;
      // Une fiche mise à jour peut revenir sous un autre identifiant : même numéro et même libellé, même rappel.
      const versions = recent
        .filter((x) => x.id === r.id || (r.ficheNumber && x.ficheNumber === r.ficheNumber && x.label === r.label))
        .map((x) => x.id);
      const known = versions.flatMap((id) => ecarts.get(id) ?? []);
      const allClosed = known.length > 0 && known.every((k) => k.closedAt);
      const lastClosed = allClosed ? new Date(Math.max(...known.map((k) => k.closedAt!.getTime()))) : null;
      const back = lastClosed ? recalledLotsSince(r, products, lastClosed) : [];
      // C01-292 : rappel étendu à d'autres lots, ou autre lot rappelé livré entre-temps, alors qu'un écart existe déjà.
      const added = known.length
        ? recalledLotsNotCited(
            r,
            products,
            known.map((k) => k.detail ?? ""),
          )
        : [];
      const surer =
        known.length > 0 && known.every((k) => STRENGTH_RANK[m.strength] < STRENGTH_RANK[strengthOfTitle(k.title)]);
      if (known.length && !back.length && !added.length && !surer) continue;
      const names = (l: typeof back) => [...new Set(l.map((p) => `${p.name}, lot ${p.lot}`))].slice(0, 5).join(" ; ");
      const why = back.length
        ? `Un lot rappelé est entré ou a été ouvert après la clôture du premier écart : ${names(back)}.`
        : added.length
          ? `Un autre lot est aussi rappelé : ${names(added)}.`
          : surer
            ? "La fiche ou vos produits ont changé : le rappel vous concerne plus sûrement qu'au premier écart."
            : null;
      const title = `Rappel produit (${STRENGTH_LABEL[m.strength].toLowerCase()}) : ${r.label}${r.brand ? ` · ${r.brand}` : ""}`,
        detail = [why, detailOf(r, m)].filter(Boolean).join(" ");
      const dedupKey = known.length ? `${base}#${known.length + 1}` : base;
      await dbx.transaction(async (tx) => {
        await openCorrectiveActionTx(tx, {
          organizationId: e.org,
          establishmentId: e.id,
          source: "rappel_produit",
          sourceId: r.id,
          dedupKey,
          title,
          detail,
          detectedAt: now,
        });
        const who = await membersWith(tx, e.org, "haccp.manage", e.id);
        await dispatchNotification(tx, e.org, who, {
          category: "hygiene",
          kind: "rappel_produit",
          title: `${e.name} : produit rappelé ${m.strength === "a_verifier" ? "à vérifier" : "dans vos achats"}`,
          body: `${r.label}${r.brand ? ` (${r.brand})` : ""} · publié le ${fmtDay(r.publishedAt)}`,
          href: `/haccp/rappels?e=${e.id}`,
        });
      });
      pushTo(ecarts, r.id, {
        sourceId: r.id,
        closedAt: null,
        title: title.slice(0, 200),
        detail: detail.slice(0, 2000),
      });
      opened++;
    }
  };
  if (only) {
    // Demande d'une personne : son erreur lui est rendue.
    for (const e of ests) await croiser(e);
  } else {
    // Un restaurant en échec ne prive pas les suivants d'un rappel de produit (C12-038).
    const suite = chacun("rappels de produits");
    for (const e of ests) await suite.essayer(`établissement ${e.id}`, () => croiser(e));
    suite.conclure();
  }
  return { opened, checked: recent.length };
}

/** Passe du planificateur : lecture au plus une fois toutes les 20 h (après 6 h), puis croisement. RappelConso injoignable : noté, le croisement a lieu. */
export async function runRecallWatch(
  now = new Date(),
  opts: { fetchImpl?: Fetch; hour?: number; force?: boolean } = {},
  dbx: DB = defaultDb,
) {
  if (process.env.ALTAIR_RAPPELCONSO === "off" || (process.env.NODE_ENV === "test" && !opts.fetchImpl))
    return { fetched: null, opened: 0 };
  if (!opts.force && (opts.hour ?? 12) < 6) return { fetched: null, opened: 0 };
  const [state] = await dbx.select().from(schema.contextSources).where(eq(schema.contextSources.source, SOURCE));
  let fetched: number | null = null;
  const due =
    opts.force ||
    !state ||
    (!(state.lastError && state.lastAttemptAt && now.getTime() - state.lastAttemptAt.getTime() < 3 * 3600_000) &&
      (!state.lastSuccessAt || now.getTime() - state.lastSuccessAt.getTime() >= MIN_INTERVAL_MS));
  if (due) {
    // Première lecture : 90 jours ; ensuite depuis la dernière réussite moins 3 jours (fiches mises à jour).
    const from = state?.lastSuccessAt
      ? new Date(state.lastSuccessAt.getTime() - 3 * 86_400_000)
      : new Date(now.getTime() - MATCH_WINDOW_DAYS * 86_400_000);
    try {
      fetched = await syncRecalls(opts.fetchImpl ?? appelExterne, dbx, now, from.toISOString().slice(0, 10));
      await markSource(dbx, true, fetched, null, now);
    } catch (e) {
      await markSource(dbx, false, null, String((e as Error).message ?? e).slice(0, 300), now);
      console.error("[rappelconso]", e);
    }
  }
  // Le croisement tourne à chaque passe : une étiquette photographiée aujourd'hui est comparée aux rappels déjà connus.
  // Un échec remonte au planificateur, donc à la supervision (C12-038) : il restait dans le journal du serveur.
  const { opened } = await matchRecallsForAll(now, dbx);
  return { fetched, opened };
}

export type RecallRow = typeof RC.$inferSelect & {
  action: {
    id: string;
    closedAt: Date | null;
    actionTaken: string | null;
    title: string;
    detail: string | null;
    /** Réponse d'un employé qui attend l'accord du responsable, ou motif du refus précédent. */
    proposedAt: Date | null;
    proposedAction: string | null;
    refusalNote: string | null;
  } | null;
};

/** Page « Rappels produits » : rappels qui concernent l'établissement, rappels récents, état de la veille. */
export async function recallOverview(
  ctx: AccessContext,
  establishmentId: string,
  opts: { search?: string | null; days?: number } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const actions = await dbx
    .select()
    .from(CA)
    .where(
      and(
        eq(CA.organizationId, ctx.organizationId),
        eq(CA.establishmentId, establishmentId),
        eq(CA.source, "rappel_produit"),
      ),
    )
    // Les rappels à traiter d'abord : au-delà de 200, un rappel ancien jamais traité disparaissait de la page (C01-070).
    .orderBy(sql`${CA.closedAt} IS NOT NULL`, desc(CA.detectedAt))
    .limit(2000);
  const ids = [...new Set(actions.map((a) => a.sourceId).filter((x): x is string => !!x))];
  const concerned = ids.length ? await dbx.select().from(RC).where(inArray(RC.id, ids)) : [];
  const byId = new Map(concerned.map((r) => [r.id, r]));
  const mine = actions
    .filter((a) => a.sourceId && byId.has(a.sourceId))
    .map((a) => ({
      ...byId.get(a.sourceId!)!,
      action: {
        id: a.id,
        closedAt: a.closedAt,
        actionTaken: a.actionTaken,
        title: a.title,
        detail: a.detail,
        proposedAt: a.proposedAt,
        proposedAction: a.proposedAction,
        refusalNote: a.refusalNote,
      },
    }));
  const s = (opts.search ?? "").trim().slice(0, 80);
  // C01-228 : une recherche porte sur un an. Limitée à 30 jours, elle répondait « aucun rappel » pour un rappel encore croisé.
  const days = Math.min(Math.max(opts.days ?? (s ? SEARCH_DAYS : 30), 1), SEARCH_DAYS);
  const where = [gte(RC.publishedAt, new Date(Date.now() - days * 86_400_000))];
  if (s) {
    const like = `%${s.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    // Étiquette d'un carton lue par une douchette : le produit et le lot sont dans le même code (C01-385).
    const carton = lireGs1(s);
    const gtin = normalizeGtin(carton ? carton.gtin : s);
    const lot = lotPattern(carton ? (carton.lot ?? "") : s);
    where.push(
      or(
        contient(RC.label, like),
        contient(RC.brand, like),
        contient(RC.references, like),
        contient(RC.subcategory, like),
        contientMots([RC.label, RC.brand, RC.subcategory], s),
        // C01-229 : le n° de lot lu sur l'emballage.
        ...(lot ? [sql`EXISTS (SELECT 1 FROM unnest(${RC.lots}) AS l(v) WHERE l.v ~ ${lot})`] : []),
        ...(gtin
          ? [
              sql`EXISTS (SELECT 1 FROM unnest(${RC.gtins}) AS g(v) WHERE CASE WHEN g.v LIKE '9%' THEN g.v ELSE substr(g.v, 2, 12) END = ${memeProduit(gtin)})`,
            ]
          : []),
      )!,
    );
  }
  const recent = await dbx
    .select()
    .from(RC)
    .where(and(...where))
    .orderBy(desc(RC.publishedAt))
    .limit(2000);
  const [state] = await dbx.select().from(schema.contextSources).where(eq(schema.contextSources.source, SOURCE));
  const [cnt] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(RC)
    .where(gte(RC.publishedAt, new Date(Date.now() - 30 * 86_400_000)));
  const n = cnt?.n ?? 0;
  return {
    mine,
    recent: recent.map((r) => ({ ...r, action: null })) as RecallRow[],
    state: state ?? null,
    last30: n,
    search: s,
  };
}

/** Vérification à la demande (bouton « Vérifier maintenant ») : croise les rappels connus avec cet établissement. */
export async function checkRecallsNow(
  ctx: AccessContext,
  establishmentId: string,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  await requireEstablishment(ctx, establishmentId, dbx);
  const known = await dbx.select({ n: sql<number>`count(*)::int` }).from(RC);
  if (!known[0]?.n)
    throw new HaccpError(
      "Aucun rappel lu pour l'instant : la veille RappelConso lit les fiches chaque matin (Donnée manquante).",
    );
  return matchRecallsForAll(now, dbx, { organizationId: ctx.organizationId, establishmentId });
}

export { strengthOfTitle };

export type OpenRecallAlert = {
  actionId: string;
  label: string;
  brand: string | null;
  publishedAt: Date;
  strength: RecallMatch["strength"];
};

/**
 * Rappels non traités d'un établissement (v0.385), pour le bandeau rouge de l'accueil HACCP et de la tablette :
 * l'équipe voit tout de suite qu'un produit acheté est rappelé, sans attendre la notification d'un responsable.
 */
export async function openRecallAlerts(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<OpenRecallAlert[]> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({
      actionId: CA.id,
      title: CA.title,
      recallId: RC.id,
      label: RC.label,
      brand: RC.brand,
      publishedAt: RC.publishedAt,
    })
    .from(CA)
    .innerJoin(RC, eq(RC.id, CA.sourceId))
    .where(
      and(
        eq(CA.organizationId, ctx.organizationId),
        eq(CA.establishmentId, establishmentId),
        eq(CA.source, "rappel_produit"),
        isNull(CA.closedAt),
      ),
    )
    // Tous les rappels ouverts (C01-073) : au-delà de 20, un rappel certain mais ancien passait derrière des « à vérifier ».
    .orderBy(desc(CA.detectedAt))
    .limit(2000);
  const alerts = rows
    .map((r) => ({
      recallId: r.recallId,
      actionId: r.actionId,
      label: r.label,
      brand: r.brand,
      publishedAt: r.publishedAt,
      strength: strengthOfTitle(r.title),
    }))
    .sort((a, b) => STRENGTH_RANK[a.strength] - STRENGTH_RANK[b.strength]);
  // Un rappel étendu à un autre lot a deux écarts ouverts (C01-292) : une seule ligne au bandeau, la plus sûre.
  const seen = new Set<string>();
  return alerts.flatMap(({ recallId, ...a }) => (seen.has(recallId) ? [] : (seen.add(recallId), [a])));
}
