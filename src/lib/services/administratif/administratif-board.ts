/**
 * Module Administratif (v0.797) : état de chaque pièce, lu en direct. Une pièce HACCP, RH ou Affichage n'est jamais
 * recopiée : elle est calculée depuis le module qui la tient (demande du porteur du 22/12/2026, « faut les lier »). Seules
 * les pièces « document » sont des fichiers déposés (business_documents). Lecture seule.
 *
 * Droits : compliance.view pour ouvrir ; chaque pièce garde en plus le droit de son module (documents.view et niveau de
 * confidentialité, haccp.view, team.view) : sans lui elle est « Réservé », jamais « Manquant ».
 */
import { parAffichage } from "@/lib/cache/par-affichage";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { getModulePacks } from "@/lib/services/account/module-packs";
import {
  FAMILIES,
  PIECES,
  concerned,
  pieceLabel,
  type Activity,
  type FamilyCode,
  type PieceDef,
  type PieceSource,
  type PieceState,
} from "@/lib/administratif/catalogue";
import { remindersOf, reminderText, stillCurrent } from "@/lib/administratif/echeances";
import { canReadSensitivity } from "@/lib/business-docs/rules";
import { SERIES_PREFIX } from "@/lib/business-docs/checklist";
import { viewOf } from "@/lib/modules/packs";
import { pluriel } from "@/lib/format/pluriel";
import { addMonths, monthEnd, monthStart, type PieceCheck } from "@/lib/team/inspection-pack";
import { canReadPayslips, listPayslips, type PayslipFile } from "@/lib/services/administratif/administratif-paie";
import { canReadPurchases, listPurchases, type PurchaseRow } from "@/lib/services/administratif/administratif-achats";
import { requireEstablishment } from "@/lib/services/core/scope";
import { workChangesSince, workChangeText } from "@/lib/services/compliance/duerp-changements";
import { movedSince } from "@/lib/services/compliance/demenagement";
import { notedControls, registerDigest, registerOverdue } from "./administratif-registre";
import { siteAnswers } from "./administratif-site";
import { haccpPms } from "@/lib/services/haccp/haccp-pms";
import { haccpPeriodSummary } from "@/lib/services/haccp/haccp-period-summary";
import { personnelBoard } from "@/lib/services/haccp/haccp-personnel";
import { pestOverview } from "@/lib/services/haccp/pest-control";
import { listPostings } from "@/lib/services/compliance/compliance-postings";
import { accidentSince, duerpChangedSince } from "@/lib/services/compliance/compliance-duerp";
import { getDuerpVersion } from "@/lib/services/compliance/compliance-duerp-versions";
import { type DuerpSnapshot } from "@/lib/services/compliance/compliance-duerp-commun";
import { rhInspectionCheck, type PackRow } from "@/lib/services/team/rh-inspection";
import { duerpState } from "@/lib/compliance/duerp";
import { todayParis } from "@/lib/web/scope";

export interface AdminDoc {
  id: string;
  title: string;
  party: string | null;
  reference: string | null;
  noticeOn: string | null;
  /** Délai de rappel propre au document (bail 180 jours, assurance 60…). */
  reminderDays: number;
  fileName: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  /** Jour où le fichier en place a été déposé, et non son tout premier dépôt (C05-093). */
  createdOn: string;
  checklistCode: string | null;
  /** « controle » : un document libre peut être un contrôle (monte-charge…). */
  category?: string;
  sensitivity: string;
  size: number | null;
  sha256: string | null;
  updatedVersion: number | null;
}
export interface PieceView {
  code: string;
  label: string;
  hint: string;
  family: FamilyCode | "autres";
  /** Source réellement utilisée (une pièce HACCP devient « document » sans le module HACCP). */
  source: PieceSource;
  sourceLabel: string;
  state: PieceState;
  detail: string;
  /** Mot de la pastille quand il est plus juste que l'état (« Expiré »). */
  badge?: string;
  /** Jours avant la date qui demande d'agir (négatif : dépassée) ; null sans date. */
  days: number | null;
  /** Identifiant du rapport ou de l'extrait déposé sans sa date : son âge est inconnu, il n'est donc pas annoncé « Prêt » (C05-091). */
  undated?: string;
  /** Page où la pièce se tient. */
  href: string;
  /** Il y a quelque chose à donner au contrôleur, avec les droits de l'utilisateur. */
  available: boolean;
  docs: AdminDoc[];
  /** Bulletins repris du module RH (pièce « paie » seulement). */
  payslips: PayslipFile[];
  /** Factures reprises du module Achats (pièce « fact » seulement). */
  purchases: PurchaseRow[];
  /** Registre de sécurité déposé en PDF et continué dans ALTAIR : les deux partent dans le dossier (C06-105). */
  withRegister?: boolean;
  /** Contrôle noté au registre dont le rapport n'est pas encore déposé : la date proposée au dépôt (C06-180). */
  notedOn?: string;
  consent: boolean;
}
export type MonthPeriod = { from: string; to: string };

const fr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const SOURCE_LABEL: Record<PieceSource, string> = {
  document: "Documents",
  haccp: "Module HACCP",
  rh: "Module RH",
  registre: "Registre de sécurité",
  affichage: "Affichage",
};
type Verdict = Pick<PieceView, "state" | "detail" | "available" | "badge" | "days" | "undated">;
const v = (state: PieceState, detail: string, available = state === "pret" || state === "verifier"): Verdict => ({
  state,
  detail,
  available,
  days: null,
});
const RESERVED = v("reserve", "Votre accès ne permet pas de voir cette pièce", false);

/** Période en mois entiers : les n derniers, mois en cours compris. */
export function lastMonths(n: number, today = todayParis()): MonthPeriod {
  const to = today.slice(0, 7);
  return { from: addMonths(to, -(n - 1)), to };
}
/** Bornes en jours, sans dépasser aujourd'hui. */
export const periodDays = (p: MonthPeriod, today: string) => ({
  from: monthStart(p.from),
  to: monthEnd(p.to) > today ? today : monthEnd(p.to),
});

/* ── Documents déposés ─────────────────────────────────────────────── */

/** Papiers à durée limitée par nature : assurance, contrat Sacem, autorisation de vidéoprotection. */
const NEEDS_EXPIRY = ["assur", "sacem", "cam"];

/** Contrôle noté au registre après le dernier rapport déposé : sa date, sinon `null`. */
export function notedSince(
  def: Pick<PieceDef, "slots">,
  docs: readonly AdminDoc[],
  noted: ReadonlyMap<string, string>,
): string | null {
  const on = def.slots.flatMap((s) => noted.get(s) ?? []).sort((a, b) => b.localeCompare(a))[0];
  return on && docs.every((d) => (d.issuedOn ?? "") < on) ? on : null;
}

/**
 * Le contrôle est fait et noté au registre, seul son rapport manque : la pièce le dit, sans jamais devenir « Prête », car un
 * contrôleur demande le papier (C06-178). Un rapport sans date garde sa demande de date : c'est peut-être celui du contrôle.
 */
export function withNoted(verdict: Verdict, docs: readonly AdminDoc[], on: string | null): Verdict {
  if (!on || verdict.undated || verdict.state === "pret" || verdict.state === "reserve") return verdict;
  if (!docs.length) return v("manquant", `Contrôle noté le ${fr(on)} au registre, rapport à déposer`);
  return { ...verdict, detail: `${verdict.detail}. Contrôle noté le ${fr(on)} au registre, nouveau rapport à déposer` };
}

/** La fiche de la pièce, où « Modifier » ajoute la date sans déposer le fichier une seconde fois. */
export const undatedHref = (establishmentId: string, documentId: string) =>
  `/administratif/documents?e=${establishmentId}&doc=${documentId}`;

/**
 * Papiers de chaque mois : début du dernier mois attendu de la période, sans jamais réclamer le mois en cours ni le mois passé, souvent
 * pas encore rangés (même tolérance que les bulletins repris de RH).
 */
export function monthlySince(period: MonthPeriod, today: string): string {
  const settled = addMonths(today.slice(0, 7), -2);
  return monthStart(period.to < settled ? period.to : settled);
}

/**
 * État d'une pièce déposée : la plus mauvaise de ses lignes ; une date dépassée la rend manquante (« Expiré »). Un ancien
 * fichier dont la suite est déposée à côté ne compte plus.
 */
export function documentVerdict(
  def: Pick<PieceDef, "maxAgeDays" | "recurring" | "optional" | "monthly"> & { code?: string },
  docs: AdminDoc[],
  today: string,
  since: string | null = null,
): Verdict {
  if (!docs.length) return def.optional ? v("na", def.optional) : v("manquant", "À déposer");
  const files = docs.filter((d) => d.fileName);
  if (!files.length) {
    // Échéance notée sans fichier : une fois passée, la page disait seulement « Fichier à joindre » quand l'accueil disait échu.
    const past = docs.flatMap((d) => remindersOf(d, today)).filter((r) => r.kind === "echeance" && r.days < 0);
    const first = past.sort((a, b) => a.days - b.days)[0];
    return first
      ? { ...v("manquant", `Expiré le ${fr(first.on)}, fichier à joindre`), badge: "Expiré", days: first.days }
      : v("verifier", "Fichier à joindre", false);
  }
  const current = stillCurrent(files);
  const first = current.filter((d) => d.expiresOn).sort((a, b) => a.expiresOn!.localeCompare(b.expiresOn!))[0];
  const act = current.flatMap((d) => remindersOf(d, today)).sort((a, b) => a.days - b.days);
  const due = act.find((r) => r.kind === "echeance"),
    notice = act.find((r) => r.kind === "preavis");
  if (due && due.days < 0)
    return { ...v("manquant", `Expiré le ${fr(due.on)}`, true), badge: "Expiré", days: due.days };
  // La date la plus proche d'abord : le préavis d'un contrat dans trois semaines cachait l'assurance qui expire dans trois jours.
  const next = act.find((r) => r.days >= 0) ?? notice ?? due;
  if (next) {
    const text = reminderText(next);
    return { ...v("verifier", text.charAt(0).toUpperCase() + text.slice(1)), days: next.days };
  }
  const newest = (dates: string[]) => dates.sort((a, b) => b.localeCompare(a))[0];
  const last = newest(files.map((d) => d.issuedOn ?? d.createdOn))!;
  if (def.maxAgeDays && !(def.recurring && first)) {
    // Seule la date écrite sur le papier donne son âge : le jour du dépôt faisait passer un vieux rapport pour neuf.
    const written = newest(files.flatMap((d) => d.issuedOn ?? []));
    if (!written || (Date.parse(today) - Date.parse(written)) / 86_400_000 > def.maxAgeDays) {
      const blank = current.find((d) => !d.issuedOn);
      if (blank)
        return {
          ...v("verifier", def.recurring ? "Date du rapport à indiquer" : "Date du document à indiquer"),
          undated: blank.id,
        };
      return v(
        "verifier",
        def.recurring
          ? `Dernier passage le ${fr(written!)}, il y a plus d'un an`
          : `Date du ${fr(written!)}, à renouveler`,
      );
    }
  }
  // Une clôture ou une facture de l'an dernier restait « Prête » pour toujours (C05-150).
  if (def.monthly && since && last < since)
    return v("verifier", `Dernier fichier du ${fr(last)}, rien de plus récent pour la période`);
  // Un papier qui se renouvelle toujours : sans échéance notée, aucun rappel ne pourrait partir.
  if (def.code && NEEDS_EXPIRY.includes(def.code) && current.some((d) => !d.expiresOn))
    return v("verifier", "Échéance à indiquer");
  const n = files.length > 1 ? `${files.length} fichiers, ` : "";
  const text = first
    ? `${n}valable jusqu'au ${fr(first.expiresOn!)}`
    : files.length > 1
      ? `${n}dernier du ${fr(last)}`
      : files[0]!.issuedOn
        ? `déposé, daté du ${fr(last)}`
        : `déposé le ${fr(last)}`;
  return v("pret", text.charAt(0).toUpperCase() + text.slice(1));
}

/** Fichiers en cours d'un restaurant, lus une fois par affichage : « À faire » les demande pour la sécurité et pour les papiers. */
export async function loadDocs(
  ctx: Pick<AccessContext, "organizationId">,
  establishmentId: string,
  dbx: DB,
): Promise<AdminDoc[]> {
  return parAffichage(dbx, ["documents administratifs", ctx.organizationId, establishmentId], () =>
    readDocs(ctx, establishmentId, dbx),
  );
}
async function readDocs(
  ctx: Pick<AccessContext, "organizationId">,
  establishmentId: string,
  dbx: DB,
): Promise<AdminDoc[]> {
  const B = schema.businessDocuments;
  const rows = await dbx
    .select({
      id: B.id,
      title: B.title,
      party: B.party,
      reference: B.reference,
      noticeOn: B.noticeOn,
      reminderDays: B.reminderDays,
      fileName: B.fileName,
      issuedOn: B.issuedOn,
      expiresOn: B.expiresOn,
      createdAt: sql`coalesce((select max(v.replaced_at) from business_document_versions v
        where v.document_id = business_documents.id), business_documents.created_at)`.mapWith(B.createdAt),
      category: B.category,
      checklistCode: B.checklistCode,
      sensitivity: B.sensitivity,
      size: B.size,
      sha256: B.sha256,
      updatedVersion: B.fileVersion,
    })
    .from(B)
    .where(and(eq(B.organizationId, ctx.organizationId), eq(B.establishmentId, establishmentId), isNull(B.archivedAt)))
    .orderBy(desc(B.createdAt));
  return rows.map(({ createdAt, ...r }) => ({ ...r, createdOn: todayParis(createdAt) }));
}

/* ── RH ────────────────────────────────────────────────────────────── */

const RH_CODES: Record<string, readonly PieceCheck["code"][]> = {
  rup: ["registre"],
  dpae: ["dpae"],
  contrats: ["contrat"],
  heures: ["planning", "presence"],
  titres: ["titre"],
  med: ["visite"],
};
const FILED_AS: Record<string, string> = { dpae: "dpae", contrats: "contrat", titres: "identite" };
/**
 * Une pièce faite de fichiers n'est à donner que si au moins un est rangé : une DPAE « non concernée » ou déclarée dont
 * l'accusé reste à ranger ouvrait « Aucun fichier disponible » (AD-03, C11-095). Un titre « à vérifier » ne part pas.
 */
export function hasCopy(rows: readonly Pick<PackRow, "filed" | "pieces">[], code: string): boolean {
  const cat = FILED_AS[code];
  return (
    !cat ||
    rows.some(
      (r) =>
        r.filed.includes(cat) && (code !== "titres" || r.pieces.some((p) => p.code === "titre" && p.status === "ok")),
    )
  );
}
/** Résumé d'une pièce sur l'équipe : « 8 salariés sur 9, 1 manquant ». Sans salarié : sans objet. */
export function teamVerdict(rows: readonly PackRow[], codes: readonly PieceCheck["code"][]): Verdict {
  if (!rows.length) return v("na", "Aucun salarié sur la période");
  const per = rows.map((r) => r.pieces.filter((p) => codes.includes(p.code) && p.status !== "na").map((p) => p.status));
  const due = per.filter((x) => x.length);
  if (!due.length) return v("na", "Aucun salarié concerné");
  if (due.every((x) => x.includes("reserve"))) return RESERVED;
  const missing = due.filter((x) => x.includes("manquant")).length,
    alert = due.filter((x) => !x.includes("manquant") && x.includes("alerte")).length,
    ok = due.length - missing - alert;
  const base = `${ok} salarié${ok > 1 ? "s" : ""} sur ${due.length}`;
  if (missing)
    return v(
      "manquant",
      `${base}, ${pluriel(missing, "manquant")}${alert ? `, ${alert} à vérifier` : ""}`,
      ok + alert > 0,
    );
  if (alert) return v("verifier", `${base}, ${alert} à vérifier`);
  return v("pret", base);
}

/**
 * Pièce « Bulletins de paie » nourrie par le module RH. Un mois terminé sans aucun bulletin est signalé ; le mois en cours et
 * le mois passé (bulletins souvent établis dans les premiers jours) ne le sont pas.
 */
export function payslipVerdict(
  slips: readonly Pick<PayslipFile, "period">[],
  deposited: number,
  period: MonthPeriod,
  today: string,
): Verdict {
  const have = new Set(slips.map((s) => s.period));
  const last = addMonths(today.slice(0, 7), -2);
  const gaps: string[] = [];
  for (let m = period.from; m <= period.to && m <= last; m = addMonths(m, 1)) if (!have.has(m)) gaps.push(m);
  const text = `${pluriel(slips.length, "bulletin repris", "bulletins repris")} de RH${deposited ? `, ${pluriel(deposited, "fichier")} ajouté${deposited > 1 ? "s" : ""}` : ""}`;
  return gaps.length
    ? v("verifier", `${text}, aucun pour ${gaps.map((m) => m.split("-").reverse().join("/")).join(", ")}`)
    : v("pret", text);
}

/* ── Affiches ──────────────────────────────────────────────────────── */

type Postings = Awaited<ReturnType<typeof listPostings>>["postings"];
export function postingsVerdict(list: Postings): Verdict {
  const due = list.filter((p) => p.applies);
  if (!due.length) return v("na", "Aucune affiche concernée");
  const fill = due.filter((p) => p.missing.length).length,
    wall = due.filter((p) => !p.missing.length && !p.onWall).length;
  if (!fill && !wall) return v("pret", due.length > 1 ? `${due.length} affiches au mur` : "Affichée");
  // Une affiche incomplète porte « À compléter » : elle ne part jamais dans un dossier remis (C05-104).
  const ready = due.length - fill;
  const parts = [
    fill ? `${pluriel(fill, "affiche")} à compléter${ready ? ` (non ${fill > 1 ? "jointes" : "jointe"})` : ""}` : "",
    wall ? `${fill ? wall : pluriel(wall, "affiche")} à mettre au mur` : "",
  ].filter(Boolean);
  return v("verifier", parts.join(", "), ready > 0);
}

/* ── Tableau complet ───────────────────────────────────────────────── */

export interface AdminBoard {
  establishment: { id: string; name: string; kind: string };
  activity: Activity;
  period: MonthPeriod;
  pieces: PieceView[];
  /** Documents déposés hors des 42 pièces. */
  others: PieceView[];
  modules: { haccp: boolean; rh: boolean };
}

/**
 * Fiche établissement : les réponses « oui / non » qui décident des pièces et contrôles sans objet. L'appelant a déjà
 * vérifié le droit et l'établissement ; le filtre par organisation reste appliqué.
 */
export async function loadActivity(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<Activity> {
  const R = schema.establishmentRegulatoryProfiles;
  const [p] = await dbx
    .select({
      terrace: R.terrace,
      licence: R.alcoholLicence,
      music: R.music,
      cameras: R.cameras,
      fryer: R.fryer,
    })
    .from(R)
    .where(and(eq(R.establishmentId, establishmentId), eq(R.organizationId, ctx.organizationId)));
  const site = await siteAnswers(ctx.organizationId, establishmentId, dbx);
  return {
    terrace: p?.terrace ?? null,
    alcohol: p?.licence ? p.licence !== "aucune" : null,
    music: p?.music ?? null,
    cameras: p?.cameras ?? null,
    fryer: p?.fryer ?? null,
    ...site,
  };
}

/** Bulletins de RH ou factures d'Achats que ce rôle n'a pas le droit de lire. */
const keptElsewhere = (ctx: AccessContext, code: string, modules: { rh: boolean; achats: boolean }) =>
  (code === "paie" && modules.rh && !canReadPayslips(ctx)) ||
  (code === "fact" && modules.achats && !canReadPurchases(ctx));

const fitsSlot = (d: PieceDef, code: string | null) =>
  !!code && d.slots.includes(code.startsWith(SERIES_PREFIX) ? code.slice(SERIES_PREFIX.length) : code);

/** Registre tenu dans ALTAIR. Audit 360°, C06-042 : un contrôle non conforme ou en retard n'est jamais annoncé « Prêt » avant une visite. */
function registerVerdict(last: string | null, toReopen: string | null): Verdict {
  if (toReopen !== null) return v("verifier", toReopen);
  return last
    ? v("pret", `Tenu dans ALTAIR, dernière ligne du ${fr(last)}`)
    : v("verifier", "Travaux notés, aucun contrôle ni exercice");
}

/** La liste des achats aide, elle ne remplace pas les originaux : jamais « Prêt » sans fichier déposé. */
function purchasesVerdict(verdict: Verdict, invoices: number, withFiles: boolean): Verdict {
  const list = `liste de ${pluriel(invoices, "facture")} reprise d'Achats`;
  return withFiles
    ? { ...verdict, detail: `${verdict.detail}, avec la ${list}` }
    : v("verifier", `${list.charAt(0).toUpperCase()}${list.slice(1)}, originaux à joindre`);
}

function pieceHref(
  establishmentId: string,
  d: PieceDef,
  verdict: Verdict,
  at: { register: boolean; toStart: boolean; live: boolean },
) {
  if (at.register) return `/administratif/securite?e=${establishmentId}`;
  if (at.toStart) return `/administratif/securite?e=${establishmentId}#noter`;
  if (at.live) return `${d.href}?e=${establishmentId}`;
  return verdict.undated
    ? undatedHref(establishmentId, verdict.undated)
    : `/administratif/documents?e=${establishmentId}&piece=${d.code}#deposer`;
}

/**
 * Toutes les pièces d'un établissement (ou seulement `only`, pour un contrôle : les autres modules ne sont pas lus).
 */
export async function adminBoard(
  ctx: AccessContext,
  establishmentId: string,
  opts: {
    period?: MonthPeriod;
    only?: readonly string[];
    /** Garde aussi les documents hors des pièces quand `only` est donné. */
    withOthers?: boolean;
    now?: Date;
  } = {},
  dbx: DB = defaultDb,
): Promise<AdminBoard> {
  assertPermission(ctx, "compliance.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const now = opts.now ?? new Date();
  const today = todayParis(now);
  const period = opts.period ?? lastMonths(3, today);
  const days = periodDays(period, today);
  const defs = opts.only ? PIECES.filter((p) => opts.only!.includes(p.code)) : PIECES;
  const need = (...codes: string[]) => defs.some((d) => codes.includes(d.code));
  const can = {
    haccp: hasPermission(ctx, "haccp.view"),
    team: hasPermission(ctx, "team.view"),
    give: hasPermission(ctx, "team.manage"),
    docs: hasPermission(ctx, "documents.view"),
  };
  const [modulePacks, activity, allDocs] = await Promise.all([
    getModulePacks(ctx, dbx),
    loadActivity(ctx, est.id, dbx),
    loadDocs(ctx, est.id, dbx),
  ]);
  const packs = viewOf({ modulePacks }).packs;
  const modules = { haccp: packs.includes("haccp"), rh: packs.includes("rh"), achats: packs.includes("achats") };
  const live = (src: PieceSource) =>
    src === "affichage" || (src === "haccp" && modules.haccp) || (src === "rh" && modules.rh);

  const haccp = modules.haccp && can.haccp;
  const rhNeeded = modules.rh && can.team && need(...Object.keys(RH_CODES));
  const [pms, records, staff, pest, team, duerp, postings, payslips, purchases, register, reopen, noted] =
    await Promise.all([
      haccp && need("pms") ? haccpPms(ctx, est.id, now, dbx) : null,
      haccp && need("rel") ? haccpPeriodSummary(ctx.organizationId, est.id, days, dbx) : null,
      haccp && need("hyg") ? personnelBoard(ctx, est.id, today, dbx) : null,
      haccp && need("nuis") ? pestOverview(ctx, est.id, now, dbx) : null,
      rhNeeded ? rhInspectionCheck(ctx, est.id, period, now, dbx, "inspection_travail") : null,
      modules.rh && need("duerp") ? getDuerpVersion(ctx, est.id, "latest", dbx) : null,
      defs.some((d) => d.postings) ? listPostings(ctx, est.id, dbx, {}, today) : null,
      modules.rh && need("paie") ? listPayslips(ctx, est.id, period, dbx) : [],
      modules.achats && need("fact") ? listPurchases(ctx, est.id, days, dbx) : [],
      need("secu") ? registerDigest(ctx.organizationId, est.id, dbx) : null,
      need("secu") ? registerOverdue(ctx.organizationId, est.id, today, dbx) : [],
      can.docs ? notedControls(ctx.organizationId, est.id, today, dbx) : new Map<string, string>(),
    ]);

  const duerpChanged = duerp ? await duerpChangedSince(ctx.organizationId, est.id, duerp.publishedAt, dbx) : false;
  // Même règle que la page du document unique : la date d'un accident demande la gestion de la conformité (C06-208).
  const duerpAccident =
    duerp && hasPermission(ctx, "compliance.manage")
      ? await accidentSince(ctx.organizationId, est.id, duerp.publishedAt, today, dbx)
      : null;

  const duerpMoved = duerp ? await movedSince(ctx.organizationId, est.id, duerp.publishedAt, dbx) : null;

  const duerpWork = duerp ? await workChangesSince(ctx.organizationId, est.id, duerp.publishedAt, today, dbx) : [];

  const liveVerdict = (d: PieceDef): Verdict => {
    if (d.source === "affichage") {
      const wanted = d.postings!;
      return postingsVerdict(
        postings!.postings.filter((p) =>
          wanted === "salaries" ? p.model.audience === "salaries" : wanted.includes(p.model.code),
        ),
      );
    }
    if (d.source === "haccp" && !can.haccp) return RESERVED;
    switch (d.code) {
      case "pms": {
        const x = pms!.validation;
        if (!x) return v("verifier", "Plan prêt, à valider dans HACCP");
        if (!x.upToDate) return v("verifier", "Modifié depuis la validation, à revalider");
        if (pms!.review.overdue) return v("verifier", `Validé le ${fr(pms!.review.lastOn!)}, revue annuelle à faire`);
        return v("pret", `Validé le ${fr(pms!.review.lastOn!)}`);
      }
      case "rel": {
        const total = records!.counts.reduce((a, c) => a + c.total, 0);
        if (!total) return v("manquant", "Aucun relevé sur la période");
        const text = `${total.toLocaleString("fr-FR")} enregistrement${total > 1 ? "s" : ""} sur la période`;
        return records!.corrective.open
          ? v("verifier", `${text}, ${records!.corrective.open} à corriger`)
          : v("pret", text);
      }
      case "hyg": {
        const s = staff!.status;
        if (s.missingTraining) return v("manquant", s.staff ? "Personne n'est formé" : "Aucun salarié en poste");
        if (!s.proven) return v("verifier", "Attestation à photographier", false);
        return v(
          "pret",
          `${pluriel(s.proven, "attestation")}, ${pluriel(s.trained, "personne formée", "personnes formées")}`,
        );
      }
      case "nuis": {
        const last = pest!.visits.find((x) => !x.cancelledAt)?.visitOn ?? null;
        const files =
          (pest!.contract?.documents.length ?? 0) + pest!.visits.reduce((a, x) => a + x.documents.length, 0);
        if (!pest!.contract && !last) return v("manquant", "Aucun contrat ni passage");
        if (pest!.contractExpired) return v("verifier", "Contrat terminé", files > 0);
        if (pest!.late) return v("verifier", "Passage en retard", files > 0);
        if (!files) return v("verifier", "Contrat ou bon de passage à photographier", false);
        return v("pret", last ? `Dernier passage le ${fr(last)}` : "Contrat en cours");
      }
      case "duerp": {
        if (!duerp) return v("manquant", "Aucune version publiée");
        const on = todayParis(duerp.publishedAt);
        if (duerpChanged) return v("verifier", `Modifié depuis la version du ${fr(on)}, à publier`);
        if (duerpState(on, false, today) === "a_relire") return v("verifier", `Version du ${fr(on)}, à relire`);
        // La page demandait de relire ou de finir l'évaluation, et la pièce s'annonçait « Prête » (C06-291).
        if (duerpAccident) return v("verifier", `Accident du ${fr(duerpAccident)} depuis la version, à relire`);
        if (duerpMoved) return v("verifier", `Version du ${fr(on)}, à relire après votre déménagement`);
        if (duerpWork[0]) return v("verifier", `Version du ${fr(on)}, à relire : ${workChangeText(duerpWork[0])}`);
        const blank = (duerp.snapshot as DuerpSnapshot).units
          .flatMap((u) => u.risks)
          .filter((r) => !r.gravity || !r.probability).length;
        return blank
          ? v("verifier", `Version du ${fr(on)}, ${pluriel(blank, "risque")} à évaluer`)
          : v("pret", `Version du ${fr(on)}`);
      }
      default: {
        if (!team) return RESERVED;
        const x = teamVerdict(team.rows, RH_CODES[d.code]!);
        // Donner une pièce du personnel demande le droit de gérer l'équipe ; les fichiers, l'accès aux données sensibles.
        const sensitive = ["dpae", "contrats", "titres", "med"].includes(d.code);
        return {
          ...x,
          available: x.available && hasCopy(team.rows, d.code) && can.give && (!sensitive || team.sensitive),
        };
      }
    }
  };

  const toReopen =
    reopen.length > 1
      ? `${reopen.length} contrôles à refaire ou à reprendre`
      : reopen[0]
        ? `${reopen[0].label} : ${reopen[0].dueOn ? "à refaire" : reopen[0].rework === "non_conforme" ? "non conforme" : "réserves à lever"}`
        : "";
  const pieces = defs.map((d): PieceView => {
    const isLive = live(d.source);
    // Registre de sécurité : un registre déposé en PDF l'emporte ; sinon celui tenu dans ALTAIR, dès sa première ligne.
    // Une simple échéance notée sans fichier ne remplace rien : elle retirait le registre du dossier du contrôle (C06-290).
    const oldRegister = allDocs.some((x) => !!x.fileName && d.slots.includes(x.checklistCode ?? ""));
    const kept = d.code === "secu" && !!register?.count && !oldRegister;
    const source: PieceSource = isLive ? d.source : kept ? "registre" : "document";
    const mine = isLive ? [] : allDocs.filter((x) => fitsSlot(d, x.checklistCode));
    const docs = can.docs ? mine.filter((x) => canReadSensitivity(ctx, x.sensitivity)) : [];
    const filed = d.code === "secu" && !kept;
    const withRegister = filed && docs.length > 0 && !!register?.count;
    const toFix = withRegister && reopen.length > 0;
    // Restaurant tout neuf : le registre se tient dans ALTAIR, « À déposer » demandait un PDF qu'il n'a pas (C06-179).
    const toStart = filed && !allDocs.some((x) => d.slots.includes(x.checklistCode ?? ""));
    const notedOn = !isLive && !kept ? notedSince(d, docs, noted) : null;
    let verdict: Verdict;
    // Hotte déposée : son ancien certificat ne demande plus rien, même s'il est toujours rangé (C06-342).
    if (!concerned(d.flag, activity) && (d.recurring || !docs.length))
      verdict = v("na", "Pas concerné d'après votre activité");
    else if (isLive) verdict = liveVerdict(d);
    else if (kept) verdict = registerVerdict(register!.last, reopen.length ? toReopen : null);
    else if (toStart && can.docs) verdict = v("manquant", "À commencer dans ALTAIR, ou ancien registre à déposer");
    else if (!can.docs || (mine.length && !docs.length)) verdict = RESERVED;
    else {
      verdict = withNoted(documentVerdict(d, docs, today, monthlySince(period, today)), docs, notedOn);
      // Registre déposé en PDF : il ne cache pas un défaut noté dans ALTAIR (C06-098).
      if (toFix && verdict.state === "pret") verdict = v("verifier", toReopen);
      else if (withRegister) verdict = { ...verdict, detail: `${verdict.detail}, avec le registre tenu dans ALTAIR` };
    }
    const mineSlips = d.code === "paie" ? payslips : [];
    const mineBuys = d.code === "fact" ? purchases : [];
    if (mineSlips.length) verdict = payslipVerdict(mineSlips, docs.length, period, today);
    else if (mineBuys.length) verdict = purchasesVerdict(verdict, mineBuys.length, docs.length > 0);
    // Pièces peut-être rangées dans RH ou Achats, que ce rôle ne voit pas : « Réservé », jamais « À déposer ».
    else if (!docs.length && keptElsewhere(ctx, d.code, modules)) verdict = RESERVED;
    return {
      code: d.code,
      label: pieceLabel(d, activity),
      hint: d.hint,
      family: d.family,
      source,
      sourceLabel: SOURCE_LABEL[source],
      ...verdict,
      href: pieceHref(est.id, d, verdict, {
        register: kept || (toFix && verdict.detail === toReopen),
        toStart,
        live: isLive,
      }),
      docs,
      payslips: mineSlips,
      purchases: mineBuys,
      ...(withRegister ? { withRegister } : {}),
      ...(notedOn ? { notedOn } : {}),
      consent: !!d.consent,
    };
  });
  // Fichier déposé avant l'ouverture du module qui tient la pièce : gardé dans « Autres documents », jamais caché.
  const known = new Set(PIECES.filter((p) => !live(p.source)).flatMap((p) => p.slots));
  const others = (can.docs ? allDocs : [])
    .filter((x) => {
      const code = x.checklistCode?.replace(/^serie_/, "") ?? null;
      return (!code || !known.has(code)) && canReadSensitivity(ctx, x.sensitivity);
    })
    .map((x): PieceView => ({
      code: `doc:${x.id}`,
      label: x.title,
      hint: "document ajouté",
      family: "autres",
      source: "document",
      sourceLabel: SOURCE_LABEL.document,
      ...documentVerdict({}, [x], today),
      href: `/administratif/documents?e=${est.id}#autres`,
      docs: [x],
      payslips: [],
      purchases: [],
      consent: false,
    }));
  return {
    establishment: { id: est.id, name: est.name, kind: est.kind },
    activity,
    period,
    pieces,
    others: opts.only && !opts.withOthers ? others.filter((o) => opts.only!.includes(o.code)) : others,
    modules,
  };
}

/** Pièces à traiter, les plus urgentes d'abord : expirées, date proche, jamais déposées, puis le reste à vérifier. */
export const toHandle = (pieces: readonly PieceView[]): PieceView[] => {
  const rank = (p: PieceView) =>
    p.days !== null && p.days < 0 ? 0 : p.days !== null && p.days <= 30 ? 1 : p.state === "manquant" ? 2 : 3;
  return pieces
    .filter((p) => p.state === "manquant" || p.state === "verifier")
    .sort((a, b) => rank(a) - rank(b) || (a.days ?? 9999) - (b.days ?? 9999));
};
export const familyLabel = (code: string) => FAMILIES.find((f) => f.code === code)?.label ?? "Autres documents";
/** Pièces d'un dossier, dans l'ordre demandé. */
export const pickPieces = (b: AdminBoard, codes: readonly string[]): PieceView[] =>
  codes.flatMap((c) => [...b.pieces, ...b.others].find((p) => p.code === c) ?? []);
