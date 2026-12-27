/**
 * RH › Contrôle URSSAF (v0.394, lot RH D) : dossier de contrôle en un clic, liste de ce qui manque, lien temporaire en
 * lecture seule (et QR code) pour le contrôleur de l'URSSAF ou l'inspecteur du travail.
 *
 * Règles (CLAUDE.md) :
 * - assertPermission (team.view pour l'état du dossier, team.manage pour télécharger le dossier ou créer, couper un lien),
 *   filtrage organization_id, requireEstablishment, writeAudit pour toute écriture et chaque consultation du lien.
 * - Même mécanique que l'accès contrôleur HACCP (table inspection_shares, scope « rh ») : jeton de 32 octets dont seule
 *   l'empreinte est en base, transmis dans le fragment de l'adresse, durée courte (1 h à 3 jours), révocable ; le lien agit
 *   avec les droits de son auteur au moment de la consultation.
 * - Le dossier ne contient ni bulletin de paie, ni NIR, ni coordonnées bancaires, ni fichier de santé (seules les dates de
 *   visite, pour l'inspection du travail et si l'auteur voit les données de santé). Titres de travail et leurs copies :
 *   seulement si l'auteur a team.sensitive. Le suivi interne (ce qui manque) n'est jamais transmis au contrôleur.
 * - Liste de pièces ALTAIR, à valider par un professionnel (src/lib/team/inspection-pack.ts) : rien n'est présenté comme une
 *   obligation légale vérifiée.
 */
import { extensionSure } from "@/lib/files/nom-fichier";
import { pieceOuAvis } from "@/lib/files/piece-illisible";
import { openFileData } from "@/lib/team/file-crypt";
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { safeZipName, type ZipEntry } from "@/lib/files/zip";
import { contractChains, contractKindLabel } from "@/lib/team/hr";
import { fileSensitivity } from "@/lib/team/file-rules";
import {
  contractCell,
  exitCell,
  internRows,
  isRegistered,
  jobCell,
  qualificationCell,
  registerCsv,
} from "@/lib/team/register-csv";
import { currentWorkPermit, employeeWorkPermits } from "@/lib/team/work-permits";
import {
  PACK_DISCLAIMER,
  PACK_PIECES,
  PIECE_STATUS_LABEL,
  employeePieces,
  mergeHirePieces,
  isPackInspector,
  monthEnd,
  monthLabel,
  monthStart,
  packGaps,
  packInspectorLabel,
  packMonths,
  packSummary,
  periodLabel,
  registerGaps,
  type PackInspector,
  type PieceCheck,
} from "@/lib/team/inspection-pack";
import { hashToken } from "@/lib/services/core/auth";
import { loadAccessContext } from "@/lib/services/core/access";
import {
  MAX_ACTIVE_SHARES,
  SHARE_DURATIONS,
  ShareUnavailableError,
  auteurValable,
  etatDesLiens,
  shareState,
} from "@/lib/services/compliance/compliance-share";
import { postingsPdf } from "@/lib/services/compliance/compliance-postings";
import { presenceMonths, presenceSheetPdf } from "@/lib/services/team/presence-sheet";
import { nightWorkersForVisits } from "@/lib/services/team/holiday-rights";
import { personnelRegister } from "@/lib/services/team/team-lecture";
import { seesCivilStatus } from "@/lib/services/team/team-commun";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { lecteurReel } from "@/lib/services/core/assistance-guard";

export class RhInspectionError extends DomainError {}

const fr = (iso: string | null | undefined) => (iso ? iso.split("-").reverse().join("/") : "");
const todayOf = (now: Date) => now.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const MAX_PACK_BYTES = 200 * 1024 * 1024;
/** Fichier rangé au plus tard ce jour-là (heure de Paris) ; null = sans limite. */
const filedBy = (createdAt: Date, until: string | null) => until === null || todayOf(createdAt) <= until;
export type PackPeriod = { from: string; to: string };

function monthsOrThrow(p: PackPeriod, today: string) {
  const m = packMonths(p.from, p.to, today);
  if (typeof m === "string") throw new RhInspectionError(m);
  return m;
}

export interface PackRow {
  id: string;
  name: string;
  position: string;
  contractKind: string;
  hiredOn: string;
  leftOn: string | null;
  /** Salarié parti dans un établissement que le lecteur ne gère pas : seuls les fichiers rangés jusqu'à ce jour. */
  filesUntil: string | null;
  /** Fichiers vraiment rangés : une pièce en règle peut n'en avoir aucun (salarié non concerné, accusé à ranger). */
  filed: readonly string[];
  pieces: PieceCheck[];
}

/**
 * État du dossier sur la période : salariés sous contrat au moins un jour de la période, pièces prêtes ou manquantes.
 * Calculé sans saisie, depuis la fiche, les contrats, les fichiers, les signatures et la feuille de présence.
 */
export async function rhInspectionCheck(
  ctx: AccessContext,
  establishmentId: string,
  period: PackPeriod,
  now = new Date(),
  dbx: DB = defaultDb,
  inspector: PackInspector = "inspection_travail",
) {
  assertPermission(ctx, "team.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const today = todayOf(now);
  const months = monthsOrThrow(period, today);
  const pStart = monthStart(period.from),
    pEnd = monthEnd(period.to);
  const sensitive = hasPermission(ctx, "team.sensitive");
  const E = schema.employees,
    C = schema.employeeContracts;
  // Le registre dit qui a travaillé dans CET établissement : un salarié muté depuis reste au dossier du restaurant quitté
  // pour la période où il y était (C02-059). Sortie = fin de contrat ou veille de la mutation.
  const here = (await personnelRegister(ctx, [est.id], dbx)).filter(
    (r) => r.entryDate <= pEnd && (r.lastEndDate === null || r.lastEndDate >= pStart),
  );
  const hereIds = [...new Set(here.map((r) => r.e.id))];
  const rows = hereIds.length
    ? await dbx
        .select({ e: E, c: C })
        .from(C)
        .innerJoin(E, eq(E.id, C.employeeId))
        .where(
          and(
            eq(C.organizationId, ctx.organizationId),
            eq(E.organizationId, ctx.organizationId),
            inArray(E.id, hereIds),
          ),
        )
    : [];
  const people = hereIds
    .map((id) => {
      const own = rows.filter((r) => r.e.id === id);
      // Toutes ses embauches, la plus récente d'abord ; `stays` : celles qui touchent la période ici.
      const chains = contractChains(
        own.map((r) => ({ ...r, id: r.c.id, amendsId: r.c.amendsId, startDate: r.c.startDate })),
      );
      const stays = here
        .filter((r) => r.e.id === id)
        .flatMap((r) => {
          const chain = chains.find((ch) => ch.root.id === r.c.id);
          return chain
            ? [{ root: chain.root.c, last: chain.versions.at(-1)!.c, entry: r.entryDate, exit: r.lastEndDate }]
            : [];
        })
        .sort((x, y) => y.entry.localeCompare(x.entry));
      const e = own[0]!.e;
      // Parti dans un établissement que le lecteur ne gère pas : rien de ce qui a été ajouté à sa fiche depuis.
      const until = canAccessEstablishment(ctx, e.establishmentId) ? null : (stays[0]?.exit ?? null);
      return { e, chains, stays, until, away: !canAccessEstablishment(ctx, e.establishmentId) };
    })
    .filter((p) => p.stays.length)
    .sort((a, b) => a.e.lastName.localeCompare(b.e.lastName, "fr") || a.e.firstName.localeCompare(b.e.firstName, "fr"));
  const ids = people.map((p) => p.e.id);

  const F = schema.employeeFiles,
    SR = schema.signatureRequests;
  const [files, sigs] = ids.length
    ? await Promise.all([
        dbx
          .select({ employeeId: F.employeeId, category: F.category, createdAt: F.createdAt })
          .from(F)
          .where(
            and(
              eq(F.organizationId, ctx.organizationId),
              inArray(F.employeeId, ids),
              inArray(F.category, ["dpae", "contrat", "identite", "sante"]),
            ),
          ),
        dbx
          .select({ employeeId: SR.employeeId, contractId: SR.contractId, status: SR.status })
          .from(SR)
          .where(and(eq(SR.organizationId, ctx.organizationId), inArray(SR.employeeId, ids), eq(SR.kind, "contrat"))),
      ])
    : [[], []];
  const untilOf = new Map(people.map((p) => [p.e.id, p.until]));
  const count = (id: string, cat: string) =>
    files.filter((f) => f.employeeId === id && f.category === cat && filedBy(f.createdAt, untilOf.get(id) ?? null))
      .length;
  const has = (id: string, cat: string) => count(id, cat) > 0;

  // Mois par mois : signature du planning et jours prévus sans pointage.
  const presence = await presenceMonths(ctx, est.id, months, now, dbx);

  const nights = sensitive
    ? await nightWorkersForVisits(
        ctx,
        people.filter((p) => !p.away).map((p) => p.e),
        today,
        pEnd,
        dbx,
      )
    : null;

  const out: PackRow[] = people.map(({ e, chains, stays, until, away }) => {
    const permits = employeeWorkPermits(e);
    const p = currentWorkPermit(permits);
    // Un accusé et un contrat par embauche : les fichiers ne suffisent que s'il y en a autant que d'embauches connues.
    const hires = chains.filter(
      (ch) => ch.root.c.startDate <= pEnd && !["dirigeant", "stage"].includes(ch.root.c.kind),
    ).length;
    const nDpae = count(e.id, "dpae"),
      nContract = count(e.id, "contrat");
    const pieceOf = ({ root, last, exit }: (typeof stays)[number]) => {
      const mySigs = sigs.filter((s) => s.employeeId === e.id && s.contractId === root.id);
      return employeePieces({
        contractKind: root.kind,
        hiredOn: root.startDate,
        leftOn: exit,
        birthDate: e.birthDate,
        registerGaps: registerGaps({
          birthDate: e.birthDate,
          nationality: e.nationality,
          gender: e.gender,
          position: last.position,
        }),
        dpae: {
          file: nDpae > 0 && nDpae >= hires,
          status: root.dpaeStatus,
          declaredOn: root.dpaeDeclaredOn,
          reference: root.dpaeReference,
        },
        contract: {
          signed: mySigs.some((s) => s.status === "signe"),
          pending: mySigs.some((s) => s.status === "en_attente"),
          file: nContract > 0 && nContract >= hires,
        },
        shared: hires > 1 ? { hires, dpae: nDpae, contract: nContract } : undefined,
        months: presence.get(e.id) ?? [],
        permit:
          sensitive && !away
            ? {
                nationality: e.nationality,
                type: p?.type ?? null,
                expiry: p?.expiry ?? null,
                validFrom: p?.validFrom ?? null,
                pending: !!p?.pending,
                copy: has(e.id, "identite"),
              }
            : null,
        medical:
          sensitive && !away
            ? {
                lastVisit: e.medicalVisitDate,
                nextDue: e.medicalVisitNextDue,
                reinforced: e.reinforcedMedical,
                disability: e.disability,
                night: nights?.has(e.id),
                file: has(e.id, "sante"),
              }
            : null,
        periodStart: pStart,
        periodEnd: pEnd,
        today,
      }).filter((x) => x.code !== "visite" || inspector === "inspection_travail"); // le suivi médical relève de l'inspection du travail
    };
    const { root, last, entry, exit } = stays[0]!;
    const pieces = mergeHirePieces(stays.map((s) => ({ hiredOn: s.root.startDate, pieces: pieceOf(s) })));
    return {
      id: e.id,
      name: `${e.firstName} ${(e.lastName || e.birthName).toUpperCase()}`.trim(),
      position: last.position,
      contractKind: root.kind,
      hiredOn: entry,
      leftOn: exit && exit <= pEnd ? exit : null,
      filesUntil: until,
      filed: ["dpae", "contrat", "identite"].filter((cat) => has(e.id, cat)),
      pieces,
    };
  });
  return {
    establishment: { id: est.id, name: est.name },
    from: period.from,
    to: period.to,
    months,
    start: pStart,
    end: pEnd,
    sensitive,
    rows: out,
    summary: packSummary(out),
    gaps: packGaps(out),
  };
}

type Check = Awaited<ReturnType<typeof rhInspectionCheck>>;

/** Registre unique du personnel en PDF (colonnes principales ; le CSV joint contient toutes les mentions). */
async function registerPdf(
  allRows: Awaited<ReturnType<typeof personnelRegister>>,
  est: string,
  permitHidden: boolean,
  today: string,
) {
  // RH-004 : les stagiaires vont dans une partie à part (tuteur, lieu de présence).
  const rows = allRows.filter(isRegistered),
    interns = internRows(allRows);
  const blocks: Block[] = [
    { kind: "title", text: "Registre unique du personnel" },
    { kind: "subtitle", text: `${est} · édité le ${fr(today)} · une ligne par embauche, dans l'ordre des entrées` },
    {
      kind: "table",
      size: 7,
      columns: [
        { label: "N°", width: 0.4 },
        { label: "Nom, prénom", width: 1.6 },
        { label: "Sexe", width: 0.7 },
        { label: "Naissance", width: 1.3 },
        { label: "Nationalité", width: 1.3 },
        { label: "Emploi, qualification", width: 2 },
        { label: "Contrat", width: 1.4 },
        { label: "Entrée", width: 1.3 },
        { label: "Sortie", width: 1.3 },
        { label: "Titre de travail", width: 1.3 },
      ],
      rows: rows.map((r, i) => [
        String(i + 1),
        `${r.e.birthName}${r.e.lastName !== r.e.birthName ? ` (${r.e.lastName})` : ""} ${r.e.firstName}`,
        r.e.gender ?? "",
        fr(r.e.birthDate),
        r.e.nationality ?? "",
        [jobCell(r), qualificationCell(r)].filter(Boolean).join(" · "),
        contractCell(r),
        fr(r.entryDate),
        exitCell(r, today),
        permitHidden
          ? "Non communiqué"
          : [r.e.workPermitType, r.e.workPermitNumber, r.e.workPermitExpiry ? `fin ${fr(r.e.workPermitExpiry)}` : ""]
              .filter(Boolean)
              .join(" "),
      ]),
    },
    ...(interns.length
      ? [
          { kind: "heading" as const, text: "Stagiaires" },
          {
            kind: "table" as const,
            size: 7,
            columns: [
              { label: "N°", width: 0.5 },
              { label: "Nom, prénom", width: 2.4 },
              { label: "Début", width: 1 },
              { label: "Fin", width: 1 },
              { label: "Tuteur", width: 2 },
              { label: "Lieu de présence", width: 2.6 },
            ],
            rows: interns.map((x, i) => [String(i + 1), x.name, x.start, x.end, x.tutor, x.place]),
          },
        ]
      : []),
    {
      kind: "para",
      size: 7,
      text: "Mentions reprises des fiches salariés saisies dans ALTAIR. Liste des mentions du registre à valider par un professionnel (C. trav. L1221-13, D1221-23 à D1221-26).",
    },
  ];
  return renderPdf(blocks, {
    title: `Registre unique du personnel · ${est}`,
    author: "ALTAIR",
    subject: est,
    footer: `${est} · registre unique du personnel`,
  });
}

type MedicalRow = { name: string; last: string | null; next: string | null };
const medicalTable = (rows: MedicalRow[]): Block => ({
  kind: "table",
  size: 8,
  columns: [
    { label: "Salarié", width: 2 },
    { label: "Dernière visite", width: 1.2 },
    { label: "Prochaine visite prévue", width: 1.4 },
  ],
  rows: rows.map((m) => [m.name, fr(m.last) || "Non renseignée", fr(m.next) || "Non renseignée"]),
});
/** Dates de visite seules (module Administratif) : aucun document de santé. */
const medicalPdf = (est: string, rows: MedicalRow[], today: string) =>
  renderPdf(
    [
      { kind: "title", text: "Suivi médical des salariés" },
      { kind: "subtitle", text: `${est} · édité le ${fr(today)} · dates saisies par l'établissement` },
      medicalTable(rows),
    ],
    { title: "Suivi médical des salariés", author: "ALTAIR", subject: est, footer: `${est} · suivi médical` },
  );

async function summaryPdf(
  c: Check,
  inspector: PackInspector,
  included: string[],
  opts: {
    author: string;
    today: string;
    external: boolean;
    medical: { name: string; last: string | null; next: string | null }[] | null;
  },
) {
  const blocks: Block[] = [
    { kind: "title", text: `Dossier de contrôle · ${packInspectorLabel(inspector)}` },
    {
      kind: "subtitle",
      text: `${c.establishment.name} · période : ${periodLabel(c.from, c.to)} · préparé le ${fr(opts.today)} par ${opts.author}`,
    },
    { kind: "heading", text: "Pièces du dossier" },
    { kind: "list", items: included },
    { kind: "heading", text: `Personnel présent sur la période (${c.rows.length})` },
    c.rows.length
      ? {
          kind: "table",
          size: 8,
          columns: [
            { label: "Salarié", width: 2 },
            { label: "Emploi", width: 2 },
            { label: "Contrat", width: 1 },
            { label: "Entrée", width: 1 },
            { label: "Sortie", width: 1 },
          ],
          rows: c.rows.map((r) => [r.name, r.position, contractKindLabel(r.contractKind), fr(r.hiredOn), fr(r.leftOn)]),
        }
      : { kind: "para", text: "Aucun salarié sous contrat sur la période." },
  ];
  if (opts.medical?.length)
    blocks.push(
      { kind: "heading", text: "Suivi médical (dates saisies par l'établissement)" },
      medicalTable(opts.medical),
    );
  if (!opts.external) {
    // Suivi interne : jamais dans le dossier remis au contrôleur.
    const gaps = c.gaps;
    blocks.push(
      {
        kind: "heading",
        text: `Suivi interne, à ne pas remettre au contrôleur : ${c.summary.pct} % des pièces prêtes`,
      },
      gaps.length
        ? {
            kind: "table",
            size: 8,
            columns: [
              { label: "Salarié", width: 1.6 },
              { label: "Pièce", width: 1.8 },
              { label: "État", width: 0.9 },
              { label: "Détail", width: 2.6 },
            ],
            rows: gaps.map((g) => [g.name, g.label, PIECE_STATUS_LABEL[g.status], g.detail]),
          }
        : { kind: "para", text: "Aucune pièce manquante dans ALTAIR." },
      { kind: "para", size: 8, text: "Ce suivi interne n'est pas transmis par le lien contrôleur." },
    );
  }
  blocks.push({ kind: "space" }, { kind: "para", size: 8, text: PACK_DISCLAIMER });
  return renderPdf(blocks, {
    title: `Dossier de contrôle ${packInspectorLabel(inspector)}`,
    author: "ALTAIR",
    subject: c.establishment.name,
    footer: "ALTAIR · document de travail, liste à valider par un professionnel",
  });
}

/** Parties du dossier RH ; le module Administratif n'en demande que certaines (option `only`, v0.797). */
export type RhPart = "registre" | "dpae" | "contrat" | "presence" | "titre" | "visite";
const FOLDER_PART: Record<string, RhPart> = {
  "01": "registre",
  "02": "dpae",
  "03": "contrat",
  "04": "presence",
  "05": "titre",
  "07": "visite",
};
/** Partie d'un fichier du dossier d'après son répertoire (null : sommaire, affiches). */
export const rhPartOf = (path: string): RhPart | null => FOLDER_PART[path.slice(0, 2)] ?? null;

/**
 * Dossier ZIP : 00-sommaire, registre (PDF et CSV), accusés DPAE, contrats signés, feuilles de présence du mois (heures et
 * signatures du planning), titres de travail (données sensibles), affiches destinées aux salariés (inspection du travail).
 * Le plan est calculé et tracé (audit, file_downloads) avant l'envoi du premier fichier.
 */
export async function rhInspectionDossier(
  ctx: AccessContext,
  establishmentId: string,
  inspectorIn: string,
  period: PackPeriod,
  opts: { author: string; ip?: string | null; external?: boolean; now?: Date; only?: ReadonlySet<RhPart> },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  // `only` (module Administratif) : seulement ces parties, sans sommaire ni affiches ; le suivi médical devient un PDF.
  const only = opts.only ?? null;
  const want = (part: RhPart) => !only || only.has(part);
  if (!isPackInspector(inspectorIn)) throw new RhInspectionError("Organisme de contrôle inconnu.");
  const inspector = inspectorIn;
  const now = opts.now ?? new Date();
  const today = todayOf(now);
  const c = await rhInspectionCheck(ctx, establishmentId, period, now, dbx, inspector);
  const sensitive = c.sensitive;
  const external = !!opts.external;
  const used = new Set<string>(["00-sommaire.pdf"]);
  const generated: ZipEntry[] = [];
  const included: string[] = [];

  if (want("registre")) {
    const register = (await personnelRegister(ctx, [c.establishment.id], dbx)).filter((r) => r.c.kind !== "dirigeant");
    const rName = safeZipName(["01 Registre du personnel", `registre-unique-du-personnel-${today}.pdf`], used);
    generated.push({
      name: rName,
      bytes: await registerPdf(register, c.establishment.name, !sensitive, today),
    });
    const rCsv = safeZipName(["01 Registre du personnel", `registre-unique-du-personnel-${today}.csv`], used);
    generated.push({
      name: rCsv,
      bytes: new TextEncoder().encode(registerCsv(register, !sensitive, !seesCivilStatus(ctx), today)),
      compress: true,
    });
    included.push(
      `Registre unique du personnel (${register.length} embauche${register.length > 1 ? "s" : ""}), en PDF et en tableur`,
    );
  }

  for (const m of want("presence") ? c.months : []) {
    const pdf = await presenceSheetPdf(ctx, c.establishment.id, "mois", monthStart(m), now, dbx);
    if (!pdf.employees) continue;
    const name = safeZipName(["04 Feuilles de presence", `feuille-de-presence-${m}.pdf`], used);
    generated.push({ name, bytes: pdf.bytes });
  }
  const presenceCount = generated.filter((g) => g.name.startsWith("04 ")).length;
  if (presenceCount)
    included.push(
      `Feuilles de présence, ${presenceCount} mois : heures prévues et faites, preuves de pointage, signature du planning par le salarié`,
    );

  // Fichiers des salariés : accusés DPAE, contrats et avenants signés, copies des titres de travail (si droit).
  const ids = c.rows.map((r) => r.id);
  const untilOf = new Map(c.rows.map((r) => [r.id, r.filesUntil]));
  const permitIds = sensitive
    ? c.rows.filter((r) => r.pieces.some((p) => p.code === "titre" && p.status !== "na")).map((r) => r.id)
    : [];
  const F = schema.employeeFiles;
  const fileRows = ids.length
    ? await dbx
        .select({
          id: F.id,
          employeeId: F.employeeId,
          category: F.category,
          title: F.title,
          fileName: F.fileName,
          mime: F.mime,
          size: F.size,
          sha256: F.sha256,
          createdAt: F.createdAt,
        })
        .from(F)
        .where(
          and(
            eq(F.organizationId, ctx.organizationId),
            inArray(F.employeeId, ids),
            inArray(F.category, ["dpae", "contrat", "identite"]),
          ),
        )
        .orderBy(asc(F.createdAt))
    : [];
  // Audit RH v0.610 (RHA-P0-1) : contrats, DPAE et pièces d'identité sont réservés aux rôles qui voient les données sensibles.
  const FILE_PART: Record<string, RhPart> = { dpae: "dpae", contrat: "contrat", identite: "titre" };
  const files = sensitive
    ? fileRows.filter(
        (f) =>
          filedBy(f.createdAt, untilOf.get(f.employeeId) ?? null) &&
          want(FILE_PART[f.category]!) &&
          (f.category !== "identite" || permitIds.includes(f.employeeId)),
      )
    : [];
  if (files.reduce((a, f) => a + f.size, 0) > MAX_PACK_BYTES)
    throw new RhInspectionError("Dossier trop volumineux : choisissez une période plus courte.");
  const nameOf = new Map(c.rows.map((r) => [r.id, r.name]));
  const folder: Record<string, string> = {
    dpae: "02 DPAE",
    contrat: "03 Contrats signes",
    identite: "05 Titres de travail",
  };
  const planned = files.map((f) => ({
    f,
    path: safeZipName(
      [folder[f.category]!, nameOf.get(f.employeeId) ?? "Salarie", `${f.title}${extensionSure(f.fileName, f.mime)}`],
      used,
    ),
  }));
  const count = (cat: string) => planned.filter((p) => p.f.category === cat).length;
  if (count("dpae")) included.push(`Accusés de réception de DPAE (${count("dpae")})`);
  if (count("contrat")) included.push(`Contrats et avenants signés (${count("contrat")})`);
  if (count("identite"))
    included.push(`Copies des titres de travail des salariés étrangers concernés (${count("identite")})`);

  let medical: { name: string; last: string | null; next: string | null }[] | null = null;
  if (inspector === "inspection_travail") {
    if (!only) {
      const p = await postingsPdf(ctx, c.establishment.id, { paper: "A4", today, audience: "salaries" }, dbx, {
        rh: true,
      });
      const name = safeZipName(["06 Affichage obligatoire", "affiches-salaries.pdf"], used);
      generated.push({ name, bytes: p.bytes });
      included.push(`Affiches destinées aux salariés (${p.count}), telles que préparées dans ALTAIR`);
    }
    if (want("visite") && sensitive && c.rows.length) {
      const E = schema.employees;
      const med = await dbx
        .select({ id: E.id, last: E.medicalVisitDate, next: E.medicalVisitNextDue })
        .from(E)
        .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.id, ids)));
      medical = c.rows
        .filter((r) => !r.filesUntil)
        .map((r) => {
          const m = med.find((x) => x.id === r.id);
          return { name: r.name, last: m?.last ?? null, next: m?.next ?? null };
        });
      included.push("Dates de visite d'information et de prévention (dans ce sommaire)");
    }
  }
  if (only && medical?.length)
    generated.push({
      name: safeZipName(["07 Suivi medical", "suivi-medical.pdf"], used),
      bytes: await medicalPdf(c.establishment.name, medical, today),
    });
  const summary = only
    ? null
    : await summaryPdf(c, inspector, included, { author: opts.author, today, external, medical });

  const logged = planned.map((p) => ({
    organizationId: ctx.organizationId,
    userId: external ? null : lecteurReel(ctx),
    source: "employee_file",
    entityId: p.f.id,
    fileName: p.path.slice(-200),
    sha256: p.f.sha256,
    sensitivity: fileSensitivity(p.f.category),
    disposition: "zip",
    ip: opts.ip ?? null,
  }));
  const allFiles = [
    ...(summary ? ["00-sommaire.pdf"] : []),
    ...generated.map((g) => g.name),
    ...planned.map((p) => p.path),
  ];
  await dbx.transaction(async (tx) => {
    if (logged.length) await tx.insert(schema.fileDownloads).values(logged);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: external ? null : ctx.userId,
      action: "rh.inspection_dossier",
      entityType: "establishment",
      entityId: c.establishment.id,
      after: { inspector, from: period.from, to: period.to, files: allFiles, external },
      ip: opts.ip ?? null,
    });
  });
  async function* entries(): AsyncGenerator<ZipEntry> {
    if (summary) yield { name: "00-sommaire.pdf", bytes: summary };
    for (const g of generated) yield g;
    for (const p of planned) {
      const [row] = await dbx
        .select({ data: F.data })
        .from(F)
        .where(and(eq(F.id, p.f.id), eq(F.organizationId, ctx.organizationId)));
      const piece = await pieceOuAvis(p.path, () => row?.data && openFileData(row.data));
      if (piece) yield piece;
    }
  }
  return {
    check: c,
    inspector,
    files: allFiles,
    entries: entries(),
    fileName: `dossier-controle-${inspector === "urssaf" ? "urssaf" : "inspection-travail"}-${period.from}${period.to !== period.from ? `-${period.to}` : ""}.zip`,
  };
}

/* ── Lien temporaire pour le contrôleur (scope « rh ») ───────────────────── */

const S = schema.inspectionShares;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export type RhShareInput = {
  establishmentId: string;
  inspector: string;
  from: string;
  to: string;
  hours: number;
  label?: string | null;
  authorName: string;
};

/** Crée un lien contrôleur RH et renvoie le jeton en clair, une seule fois (il n'est pas conservé). */
export async function createRhShare(ctx: AccessContext, input: RhShareInput, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isPackInspector(input.inspector)) throw new RhInspectionError("Organisme de contrôle inconnu.");
  if (!(SHARE_DURATIONS as readonly number[]).includes(input.hours))
    throw new RhInspectionError("Durée de validité invalide.");
  monthsOrThrow({ from: input.from, to: input.to }, todayOf(now));
  const est = await requireEstablishment(ctx, input.establishmentId, dbx);
  const label = input.label?.trim() ? input.label.trim().slice(0, 120) : null;
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + input.hours * 3_600_000);
  return dbx.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`inspection_share:${est.id}`}))`);
    const [{ n } = { n: 0 }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(S)
      .where(
        and(
          eq(S.organizationId, ctx.organizationId),
          eq(S.establishmentId, est.id),
          isNull(S.revokedAt),
          gt(S.expiresAt, now),
        ),
      );
    if (n >= MAX_ACTIVE_SHARES)
      throw new RhInspectionError(
        `${MAX_ACTIVE_SHARES} liens actifs au plus : coupez un lien avant d'en créer un autre.`,
      );
    const [row] = await tx
      .insert(S)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: est.id,
        inspectorCode: input.inspector,
        tokenHash: hashToken(token),
        label,
        createdBy: ctx.userId,
        createdByName: (input.authorName || "Responsable").slice(0, 120),
        expiresAt,
        scope: "rh",
        periodFrom: monthStart(input.from),
        periodTo: monthEnd(input.to),
      })
      .returning({ id: S.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "rh.share_create",
      entityType: "inspection_share",
      entityId: row!.id,
      after: {
        establishmentId: est.id,
        scope: "rh",
        inspector: input.inspector,
        from: input.from,
        to: input.to,
        hours: input.hours,
        label,
        expiresAt: expiresAt.toISOString(),
      },
    });
    return { id: row!.id, token, expiresAt };
  });
}

/** Liens contrôleur RH d'un établissement (les plus récents d'abord), sans jeton. */
export async function listRhShares(ctx: AccessContext, establishmentId: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({
      id: S.id,
      inspectorCode: S.inspectorCode,
      label: S.label,
      scope: S.scope,
      createdBy: S.createdBy,
      createdByName: S.createdByName,
      createdAt: S.createdAt,
      expiresAt: S.expiresAt,
      revokedAt: S.revokedAt,
      accessCount: S.accessCount,
      lastAccessAt: S.lastAccessAt,
      periodFrom: S.periodFrom,
      periodTo: S.periodTo,
    })
    .from(S)
    .where(and(eq(S.organizationId, ctx.organizationId), eq(S.establishmentId, est.id), eq(S.scope, "rh")))
    .orderBy(desc(S.createdAt))
    .limit(30);
  return (await etatDesLiens(rows, ctx.organizationId, est.id, now, dbx)).map((r) => ({
    ...r,
    inspectorLabel: packInspectorLabel(r.inspectorCode),
  }));
}

/** Coupe un lien contrôleur RH (il reste dans la liste, marqué « Révoqué »). */
export async function revokeRhShare(ctx: AccessContext, establishmentId: string, shareId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  if (!/^[0-9a-f-]{36}$/i.test(shareId)) throw new RhInspectionError("Lien introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(S)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(S.id, shareId),
          eq(S.organizationId, ctx.organizationId),
          eq(S.establishmentId, est.id),
          eq(S.scope, "rh"),
          isNull(S.revokedAt),
        ),
      )
      .returning({ id: S.id });
    if (!row) throw new RhInspectionError("Lien introuvable ou déjà coupé.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "rh.share_revoke",
      entityType: "inspection_share",
      entityId: row.id,
      after: { establishmentId: est.id },
    });
  });
}

async function resolveRhShare(token: string, now: Date, dbx: DB) {
  if (!TOKEN_RE.test(token)) throw new ShareUnavailableError();
  const [share] = await dbx
    .select()
    .from(S)
    .where(eq(S.tokenHash, hashToken(token)));
  if (
    !share ||
    share.scope !== "rh" ||
    !share.periodFrom ||
    !share.periodTo ||
    !isPackInspector(share.inspectorCode) ||
    shareState(share, now) !== "actif" ||
    !share.createdBy
  )
    throw new ShareUnavailableError();
  const ctx = await loadAccessContext(share.createdBy, share.organizationId, dbx);
  if (!auteurValable("rh", ctx, share.establishmentId)) throw new ShareUnavailableError();
  return {
    share,
    ctx,
    inspector: share.inspectorCode as PackInspector,
    period: { from: share.periodFrom.slice(0, 7), to: share.periodTo.slice(0, 7) },
  };
}

async function recordAccess(share: typeof S.$inferSelect, kind: "view" | "dossier", ip: string | null, dbx: DB) {
  await dbx.transaction(async (tx) => {
    await tx
      .update(S)
      .set({ accessCount: sql`${S.accessCount} + 1`, lastAccessAt: new Date() })
      .where(and(eq(S.id, share.id), eq(S.organizationId, share.organizationId)));
    await writeAudit(tx, {
      organizationId: share.organizationId,
      userId: null,
      action: "rh.share_access",
      entityType: "inspection_share",
      entityId: share.id,
      after: { kind, scope: "rh", inspector: share.inspectorCode, establishmentId: share.establishmentId },
      ip,
    });
  });
}

/** Ce que voit le contrôleur : établissement, organisme, période, personnel et pièces disponibles (aucun suivi interne). Tracé. */
export async function publicRhShareView(token: string, ip: string | null, now = new Date(), dbx: DB = defaultDb) {
  const { share, ctx, inspector, period } = await resolveRhShare(token, now, dbx);
  const c = await rhInspectionCheck(ctx, share.establishmentId, period, now, dbx, inspector);
  await recordAccess(share, "view", ip, dbx);
  // Seules les pièces présentes sont citées (le contrôleur ne voit jamais le suivi interne ni ce qui manque).
  const ready = (code: string) =>
    c.rows.filter((r) => r.pieces.some((p) => p.code === code && p.status === "ok")).length;
  const pieces = PACK_PIECES.filter((p) => p.code !== "visite" && (p.code !== "titre" || c.sensitive))
    .map((p) => ({ label: p.label, ready: p.code === "registre" ? c.rows.length : ready(p.code) }))
    .filter((p) => p.ready > 0);
  return {
    establishment: c.establishment.name,
    inspector: packInspectorLabel(inspector),
    label: share.label,
    createdByName: share.createdByName,
    expiresAt: share.expiresAt,
    period: periodLabel(period.from, period.to),
    months: c.months.map(monthLabel),
    employees: c.rows.map((r) => ({
      name: r.name,
      position: r.position,
      contract: contractKindLabel(r.contractKind),
      hiredOn: r.hiredOn,
      leftOn: r.leftOn,
    })),
    pieces,
  };
}

/** Dossier ZIP du lien contrôleur RH (sommaire sans suivi interne), édité avec les droits de l'auteur du lien. Tracé. */
export async function publicRhShareDossier(token: string, ip: string | null, now = new Date(), dbx: DB = defaultDb) {
  const { share, ctx, inspector, period } = await resolveRhShare(token, now, dbx);
  const out = await rhInspectionDossier(
    ctx,
    share.establishmentId,
    inspector,
    period,
    { author: `${share.createdByName} (lien contrôleur)`, ip, external: true, now },
    dbx,
  );
  await recordAccess(share, "dossier", ip, dbx);
  return out;
}
