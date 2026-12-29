/**
 * Alertes sanitaires (HX-09, audit v0.610) : deux parcours guidés, chacun ouvre un écart au registre des actions
 * correctives (openCorrectiveActionTx), jamais supprimé ; le journal horodaté est celui du registre et de l'audit.
 * - Rappel ou retrait demandé par un fournisseur : produit + lot ; ALTAIR retrouve livraisons, étiquettes et préparations
 *   (searchLot) dans tous les sites donnés et ouvre un écart par site concerné (lot retrouvé nulle part : site choisi).
 * - Suspicion de TIAC : date du repas, plats, nombre de malades, symptômes (sans nom ni donnée de santé nominative) ; un
 *   écart sur le site ; ALTAIR liste les plats témoins et préparations des jours précédant le repas.
 * Aucun envoi externe : les démarches officielles sont rappelées, l'établissement les fait lui-même.
 * Droits : haccp.record (tout salarié qui tient les registres). Filtrage organization_id + requireEstablishment.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { phraseTapee } from "@/lib/haccp/phrase-tapee";
import { lotDuCode } from "@/lib/stock/gs1";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { alertDetail, listeCourte, lotKey, RECALL_STEPS, TIAC_STEPS } from "@/lib/haccp/alerts";
import { lotsSaisis, sameLotKey } from "@/lib/haccp/lot-number";
import { openCorrectiveActionTx } from "@/lib/services/haccp/haccp-corrective-commun";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { searchImportedLot } from "@/lib/services/haccp/haccp-import";
import { searchLot } from "@/lib/services/haccp/haccp-lot-search";
import { serviceDay } from "@/lib/haccp/service-time";
import { HaccpError } from "@/lib/haccp/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { aLieu } from "@/lib/format/lieu";
import { lotsEnStock } from "@/lib/haccp/lots-en-stock";

const DAY = 86_400_000;
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const frDay = (iso: string) => iso.split("-").reverse().join("/");
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `${max} caractères au plus`)
    .optional()
    .nullable()
    .transform((v) => v || null);

const recallSchema = z.object({
  establishmentIds: z.array(z.string().uuid("Établissement invalide")).min(1, "Choisissez un établissement").max(200),
  /** Site où ouvrir l'écart si le lot n'est retrouvé nulle part (défaut : tous les sites donnés). */
  fallbackEstablishmentId: z.string().uuid("Établissement invalide").optional().nullable(),
  product: z.string().trim().min(2, "Nom du produit obligatoire").max(120),
  lot: z.string().trim().min(2, "N° de lot obligatoire").max(60).transform(lotDuCode),
  supplier: optText(120),
  reason: optText(300),
});

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * C01-022 : une deuxième déclaration pour le même repas ou le même lot n'est plus perdue. L'écart déjà ouvert suffit s'il
 * dit déjà tout (double envoi) ; s'il est clos, ou si la déclaration apporte une information (plus de malades, autres
 * plats, autre produit), un nouvel écart numéroté s'ouvre : le registre est en ajout seul, l'ancien n'est pas retouché.
 */
async function alertKeyTx(tx: Tx, organizationId: string, base: string, facts: (string | null)[]) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`${organizationId}:${base}`}))`);
  const CA = schema.haccpCorrectiveActions;
  const rows = await tx
    .select({ key: CA.dedupKey, detail: CA.detail, closedAt: CA.closedAt })
    .from(CA)
    .where(
      and(
        eq(CA.organizationId, organizationId),
        or(eq(CA.dedupKey, base), sql`starts_with(${CA.dedupKey}, ${`${base}#`})`),
      ),
    );
  const said = facts.filter((f): f is string => !!f).map((f) => f.toLowerCase());
  const same = rows.find((r) => !r.closedAt && said.every((f) => (r.detail ?? "").toLowerCase().includes(f)));
  if (same) return { key: same.key!, fresh: false };
  return { key: rows.length ? `${base}#${rows.length + 1}` : base, fresh: true };
}

/** C01-023 : les responsables HACCP du site sont prévenus tout de suite (avant : seulement à la relance de 2 h). */
async function warnManagersTx(
  tx: Tx,
  ctx: AccessContext,
  o: { establishmentId: string; kind: string; title: string; body: string },
) {
  const who = await membersWith(tx, ctx.organizationId, "haccp.manage", o.establishmentId, ctx.userId);
  await dispatchNotification(tx, ctx.organizationId, who, {
    category: "hygiene",
    kind: o.kind,
    title: o.title.slice(0, 200),
    body: o.body.slice(0, 900),
    href: `/haccp/actions-correctives?e=${o.establishmentId}`,
    sansDoublon: true,
  });
}

/** Rappel fournisseur : un écart par site concerné, avec ce qu'ALTAIR a retrouvé du lot. */
export async function startSupplierRecall(
  ctx: AccessContext,
  raw: z.input<typeof recallSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  const data = recallSchema.parse(raw);
  const ests = [];
  for (const id of [...new Set(data.establishmentIds)]) ests.push(await requireEstablishment(ctx, id, dbx));
  const ids = ests.map((e) => e.id);
  const found = await searchLot(ctx, ids, data.lot, dbx);
  // C01-231 : l'historique repris d'un autre logiciel compte aussi, comme sur la page « Retrouver un lot ».
  const old = await searchImportedLot(ctx, ids, data.lot, dbx);
  const incomplete = found.incomplete || old.incomplete;
  const perSite = (id: string) => ({
    receptions: found.receptions.filter((x) => x.establishmentId === id).length,
    labels: found.labels.filter((x) => x.establishmentId === id).length,
    lots: found.lots.filter((x) => x.establishmentId === id),
    preparations: found.preparations.filter((x) => x.establishmentId === id),
    imported: old.rows.filter((x) => x.establishmentId === id).length,
  });
  const touched = ests.filter((e) => {
    const s = perSite(e.id);
    return s.receptions + s.labels + s.lots.length + s.preparations.length + s.imported > 0;
  });
  const fallback = ests.filter((e) => e.id === data.fallbackEstablishmentId);
  // Recherche coupée (trop de résultats) : un site peut manquer, tous les sites choisis sont donc prévenus.
  const targets = incomplete ? ests : touched.length ? touched : fallback.length ? fallback : ests;
  const opened = await dbx.transaction(async (tx) => {
    const out: { establishmentId: string; establishmentName: string; actionId: string }[] = [];
    for (const e of targets) {
      const s = perSite(e.id);
      const preps = listeCourte(s.preparations.map((p) => `${p.productLabel} (${p.lotNumber})`));
      const lines = [
        phraseTapee(
          `${data.product}, lot ${data.lot}${data.supplier ? `, fournisseur ${data.supplier}` : ""}${data.reason ? ` : ${data.reason}` : ""}`,
        ),
        // « Trouvé ici : 0 livraison, 0 étiquette… » se lisait comme une bonne nouvelle : le lot peut être là sans avoir été noté.
        s.receptions + s.labels + s.lots.length + s.preparations.length + s.imported === 0
          ? "Aucune trace de ce lot dans ALTAIR ici : vérifiez les réserves, les frigos et les congélateurs."
          : `Trouvé ici : ${pluriel(s.receptions, "livraison")}, ${pluriel(s.labels, "étiquette")}, ${lotsEnStock(s.lots)}, ${pluriel(s.preparations.length, "préparation")}${preps ? ` : ${preps}` : ""}.`,
        ...(s.imported
          ? [`Dans l'historique importé : ${pluriel(s.imported, "ligne")}, à relire dans « Retrouver un lot ».`]
          : []),
        ...(incomplete
          ? ["Recherche incomplète : trop de résultats pour ce n° de lot. Vérifiez aussi les registres à la main."]
          : []),
      ];
      const { key, fresh } = await alertKeyTx(
        tx,
        ctx.organizationId,
        `rappel_fournisseur:${e.id}:${lotKey(data.lot)}`,
        [data.product, data.supplier, data.reason],
      );
      const title = `Rappel fournisseur : ${data.product} (lot ${data.lot})`;
      const actionId = await openCorrectiveActionTx(tx, {
        organizationId: ctx.organizationId,
        establishmentId: e.id,
        source: "rappel_fournisseur",
        dedupKey: key,
        title,
        detail: alertDetail(lines, RECALL_STEPS),
        detectedAt: now,
        createdBy: ctx.userId,
      });
      if (fresh)
        await warnManagersTx(tx, ctx, {
          establishmentId: e.id,
          kind: "rappel_fournisseur",
          title: `Rappel fournisseur ${aLieu(e.name)} : ${data.product} (lot ${data.lot})`,
          body: lines.join(" "),
        });
      out.push({ establishmentId: e.id, establishmentName: e.name, actionId });
    }
    return out;
  });
  return { opened, found, steps: RECALL_STEPS };
}

const tiacSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide"),
  mealDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date du repas incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date du repas incomplète : choisissez le jour, le mois et l'année."),
  dishes: z.string().trim().min(2, "Indiquez les plats servis ou suspectés").max(300),
  sickCount: z
    .union([z.string(), z.number()])
    .optional()
    .nullable()
    .transform((v) => (v === undefined || v === null || v === "" ? null : Number(v)))
    .refine((v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 10_000), "Nombre de malades invalide"),
  symptoms: optText(200),
});

/** Suspicion de TIAC : un écart sur le site, plats témoins et préparations des 3 jours précédant le repas. */
export async function startTiacSuspicion(
  ctx: AccessContext,
  raw: z.input<typeof tiacSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  const data = tiacSchema.parse(raw);
  const est = await requireEstablishment(ctx, data.establishmentId, dbx);
  if (data.mealDate > parisDay(now)) throw new HaccpError("Le repas ne peut pas être dans le futur.");
  const K = schema.kitchenLabels;
  const from = new Date(Date.parse(`${data.mealDate}T00:00:00Z`) - 3 * DAY);
  const to = new Date(Date.parse(`${data.mealDate}T00:00:00Z`) + 2 * DAY);
  const labels = await dbx
    .select({
      id: K.id,
      kind: K.kind,
      productLabel: K.productLabel,
      lotNumber: K.lotNumber,
      producedAt: K.producedAt,
      dlc: K.dlc,
      service: K.service,
    })
    .from(K)
    .where(
      and(
        eq(K.organizationId, ctx.organizationId),
        eq(K.establishmentId, est.id),
        isNull(K.cancelledAt),
        inArray(K.kind, ["temoin", "production"]),
        gte(K.producedAt, from),
        lt(K.producedAt, to),
      ),
    )
    // Sans plafond (C01-072) : cinq jours d'un seul site ; à 200, les étiquettes du jour du repas disparaissaient.
    .orderBy(asc(K.producedAt));
  // Les plats témoins du jour du repas d'abord : ce sont eux que l'enquête demande.
  const mealDay = (l: { producedAt: Date }) => serviceDay(new Date(l.producedAt)) === data.mealDate;
  const temoins = labels.filter((l) => l.kind === "temoin");
  const witnesses = [...temoins.filter(mealDay), ...temoins.filter((l) => !mealDay(l))];
  const productions = labels.filter((l) => l.kind === "production");
  const sick = data.sickCount === null ? null : pluriel(data.sickCount, "malade signalé");
  const lines = [
    `Repas du ${frDay(data.mealDate)} : ${phraseTapee(data.dishes)}`,
    phraseTapee(`${sick ?? "Nombre de malades non renseigné"}${data.symptoms ? `, symptômes : ${data.symptoms}` : ""}`),
    witnesses.length
      ? `${pluriel(witnesses.length, "plat témoin", "plats témoins")} : ${listeCourte(witnesses.map((w) => `${w.productLabel} (${w.lotNumber})`))}.`
      : "Aucun plat témoin étiqueté dans ALTAIR pour ces jours.",
  ];
  const title = `Suspicion d'intoxication (TIAC) : repas du ${frDay(data.mealDate)}`;
  const actionId = await dbx.transaction(async (tx) => {
    const { key, fresh } = await alertKeyTx(tx, ctx.organizationId, `tiac:${est.id}:${data.mealDate}`, [
      data.dishes,
      sick && `\n${sick}`,
      data.symptoms,
    ]);
    const id = await openCorrectiveActionTx(tx, {
      organizationId: ctx.organizationId,
      establishmentId: est.id,
      source: "tiac",
      dedupKey: key,
      title,
      detail: alertDetail(lines, TIAC_STEPS),
      detectedAt: now,
      createdBy: ctx.userId,
    });
    if (fresh)
      await warnManagersTx(tx, ctx, {
        establishmentId: est.id,
        kind: "tiac",
        title: `Suspicion d'intoxication ${aLieu(est.name)} : repas du ${frDay(data.mealDate)}`,
        body: lines.join(" "),
      });
    return id;
  });
  return { actionId, establishmentName: est.name, witnesses, productions, steps: TIAC_STEPS };
}

export type OpenSanitaryAlert = {
  actionId: string;
  kind: "rappel_fournisseur" | "tiac";
  /** Titre de l'écart, sans son préfixe : « Crème (lot L-42) » ou « repas du 24/12/2026 ». */
  subject: string;
  detectedAt: Date;
};

/**
 * Alertes sanitaires encore ouvertes d'un site, pour le bandeau de l'accueil et de la tablette (appli HACCP, tour 33) :
 * un lot signalé le matin ne se voyait que dans les actions correctives, l'équipe du soir pouvait encore le servir.
 */
export async function openSanitaryAlerts(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<OpenSanitaryAlert[]> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const CA = schema.haccpCorrectiveActions;
  const rows = await dbx
    .select({ actionId: CA.id, source: CA.source, title: CA.title, detectedAt: CA.detectedAt })
    .from(CA)
    .where(
      and(
        eq(CA.organizationId, ctx.organizationId),
        eq(CA.establishmentId, establishmentId),
        inArray(CA.source, ["rappel_fournisseur", "tiac"]),
        isNull(CA.closedAt),
      ),
    )
    .orderBy(desc(CA.detectedAt));
  // Un complément (plus de malades) ouvre un deuxième écart pour le même repas : une seule ligne au bandeau.
  const parSujet = new Map<string, OpenSanitaryAlert>();
  for (const r of rows) {
    const kind = r.source === "tiac" ? "tiac" : "rappel_fournisseur";
    const subject = r.title.replace(/^[^:]+ : /, "");
    const cle = `${kind}|${subject}`;
    if (!parSujet.has(cle)) parSujet.set(cle, { actionId: r.actionId, kind, subject, detectedAt: r.detectedAt });
  }
  return [...parSujet.values()];
}

/**
 * Même lot écrit avec ou sans tiret, « L » ou « Lot » (C01-218), et chacun des lots d'une saisie qui en porte plusieurs
 * (C01-230) ; précédé de « = », donc sans confusion avec `lotKey`.
 */
const sameLot = (v: string) => lotsSaisis(v).map((l) => `=${sameLotKey(l)}`);

/**
 * Parmi ces n° de lot, ceux qu'un rappel fournisseur encore ouvert concerne (appli HACCP, tour 34). Tous les sites de
 * l'organisation comptent : un lot rappelé dans un restaurant l'est aussi pour l'autre, même s'il n'y était pas encore livré.
 */
export async function recalledLots(
  ctx: AccessContext,
  lots: readonly (string | null | undefined)[],
  dbx: DB = defaultDb,
): Promise<string[]> {
  assertPermission(ctx, "haccp.view");
  const demandes = [...new Set(lots.flatMap((l) => (l && lotKey(l).length >= 2 ? [l.trim()] : [])))];
  if (!demandes.length) return [];
  const CA = schema.haccpCorrectiveActions;
  const rows = await dbx
    .select({ key: CA.dedupKey, title: CA.title, establishmentId: CA.establishmentId })
    .from(CA)
    .where(and(eq(CA.organizationId, ctx.organizationId), eq(CA.source, "rappel_fournisseur"), isNull(CA.closedAt)));
  // Clé écrite par alertKeyTx : « rappel_fournisseur:<site>:<lot> », suivie de « #2 » pour un complément.
  const rappeles = new Set(
    rows.flatMap((r) => {
      const k = (r.key ?? "").slice(`rappel_fournisseur:${r.establishmentId}:`.length);
      const lot = k.replace(/#\d+$/, "");
      // La clé a perdu les espaces entre plusieurs lots ; le titre les garde.
      return [k, lot, ...sameLot(lot), ...sameLot(/\(lot (.+)\)$/.exec(r.title)?.[1] ?? "")];
    }),
  );
  return demandes.filter((l) => [lotKey(l), ...sameLot(l)].some((k) => rappeles.has(k)));
}

/** Avertissement après l'enregistrement d'un lot rappelé, ou null. Une lecture ratée ne fait pas échouer la saisie déjà faite. */
export async function recalledLotNotice(ctx: AccessContext, lot: string, dbx: DB = defaultDb): Promise<string | null> {
  try {
    const [l] = await recalledLots(ctx, [lotDuCode(lot)], dbx);
    return l ? `Attention, lot ${l} rappelé par le fournisseur : ne pas l'utiliser, le mettre à part.` : null;
  } catch (e) {
    console.error("[haccp] lot rappelé", e);
    return null;
  }
}

/** Ligne de traçabilité d'un lot reçu sans contrôle : le numéro de sa commande est entre ces deux morceaux. */
const RECEIVED_WITH_ORDER = ["Reçu avec la commande ", ", livraison non contrôlée"] as const;
export const receivedWithOrder = (number: string) => RECEIVED_WITH_ORDER.join(number);

/** Lots reçus sur une commande et rappelés par le fournisseur (C01-387) : rien ne le disait à la réception. */
export async function recalledOrderLots(ctx: AccessContext, orderId: string, dbx: DB = defaultDb): Promise<string[]> {
  assertPermission(ctx, "haccp.view");
  const S = schema.stockExpiryLots,
    OL = schema.purchaseOrderLines,
    RC = schema.receptionControls,
    RL = schema.receptionControlLines,
    PO = schema.purchaseOrders,
    T = schema.traceLabels;
  const [stock, register, traced] = await Promise.all([
    dbx
      .select({ lot: S.lotNumber })
      .from(S)
      .innerJoin(OL, eq(OL.id, S.orderLineId))
      .where(and(eq(S.organizationId, ctx.organizationId), eq(OL.orderId, orderId), isNull(S.closedAt))),
    dbx
      .select({ lot: RL.lotNumber })
      .from(RL)
      .innerJoin(RC, eq(RC.id, RL.controlId))
      .where(and(eq(RC.organizationId, ctx.organizationId), eq(RC.purchaseOrderId, orderId), isNull(RC.cancelledAt))),
    // Lot noté sans contrôler la livraison (CA01-10) : sa ligne de traçabilité porte le numéro de la commande.
    dbx
      .select({ lot: T.lotNumber })
      .from(T)
      .innerJoin(PO, and(eq(PO.organizationId, T.organizationId), eq(PO.establishmentId, T.establishmentId)))
      .where(
        and(
          eq(PO.organizationId, ctx.organizationId),
          eq(PO.id, orderId),
          eq(T.usage, "reception"),
          eq(T.comment, sql`${RECEIVED_WITH_ORDER[0]} || ${PO.number} || ${RECEIVED_WITH_ORDER[1]}`),
          isNull(T.cancelledAt),
        ),
      ),
  ]);
  return recalledLots(
    ctx,
    [...stock, ...register, ...traced].map((x) => x.lot),
    dbx,
  );
}
