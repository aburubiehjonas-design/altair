/**
 * Mode S.O.S. contrôle (§15.2, v0.92) : fiche d'un organisme pour un établissement, et dossier ZIP avec sommaire.
 *
 * Règles (CLAUDE.md, ADR-092 à ADR-096) :
 * - assertPermission (compliance.view, puis documents.view pour le dossier), filtrage organization_id, requireEstablishment.
 * - Le dossier est limité aux rubriques de l'organisme (catégories du coffre, HACCP, registre) et aux niveaux de sensibilité
 *   lisibles par le rôle : on ne remet jamais tout le coffre.
 * - Préparer un dossier est tracé : journal d'audit (liste des pièces) et file_downloads pour chaque pièce confidentielle ou
 *   restreinte, AVANT l'envoi du premier fichier.
 * - Le sommaire répète qu'ALTAIR ne délivre aucune certification et que rien n'y est validé par un professionnel.
 */
import { extensionSure } from "@/lib/files/nom-fichier";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { docCategoryLabel, dueLabel, dueState, mustLogDownload, readableLevels } from "@/lib/business-docs/rules";
import { inspectorByCode, TO_DOCUMENT, type Inspector } from "@/lib/compliance/inspections";
import { ITEM_STATE_LABEL, READINESS_COLOR, READINESS_COLOR_LABEL, domainLabel } from "@/lib/compliance/rules";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { safeZipName, type ZipEntry } from "@/lib/files/zip";
import { registerCsv } from "@/lib/team/register-csv";
import { complianceOverview, ComplianceError, type OverviewRow } from "@/lib/services/compliance/compliance";
import { dossierPeriodError, haccpDossier } from "@/lib/services/haccp/haccp-dossier";
import { duerpPdf, getDuerpVersion } from "@/lib/services/compliance/compliance-duerp-versions";
import { personnelRegister } from "@/lib/services/team/team-lecture";
import { seesCivilStatus } from "@/lib/services/team/team-commun";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { lecteurReel } from "@/lib/services/core/assistance-guard";

const fr = (iso: string) => iso.split("-").reverse().join("/");
const MAX_SOS_BYTES = 200 * 1024 * 1024;

function inspectorOrThrow(code: string): Inspector {
  const i = inspectorByCode(code);
  if (!i) throw new ComplianceError("Organisme de contrôle inconnu.");
  return i;
}

/** Documents en cours (non archivés) des catégories de l'organisme, aux niveaux lisibles par le rôle, sans contenu. */
async function inspectorDocuments(
  ctx: AccessContext,
  establishmentId: string,
  inspector: Inspector,
  today: string,
  dbx: DB,
) {
  if (!inspector.docCategories.length || !hasPermission(ctx, "documents.view")) return [];
  const B = schema.businessDocuments;
  const rows = await dbx
    .select({
      id: B.id,
      title: B.title,
      category: B.category,
      expiresOn: B.expiresOn,
      reminderDays: B.reminderDays,
      fileName: B.fileName,
      mime: B.mime,
      size: B.size,
      sha256: B.sha256,
      sensitivity: B.sensitivity,
      issuedOn: B.issuedOn,
    })
    .from(B)
    .where(
      and(
        eq(B.organizationId, ctx.organizationId),
        eq(B.establishmentId, establishmentId),
        isNull(B.archivedAt),
        inArray(B.category, inspector.docCategories),
        inArray(B.sensitivity, readableLevels(ctx)),
      ),
    )
    .orderBy(asc(B.category), asc(B.title));
  return rows.map((d) => ({
    ...d,
    due: dueState(d.expiresOn, d.reminderDays, today),
    hasFile: !!d.fileName && d.size !== null,
  }));
}

export type SosFile = Awaited<ReturnType<typeof sosFile>>;

/**
 * Fiche S.O.S. d'un organisme pour un établissement : obligations rattachées (activées et à valider), documents disponibles,
 * pièces manquantes (obligations activées en rouge), rubriques HACCP et registre selon les droits.
 */
export async function sosFile(
  ctx: AccessContext,
  establishmentId: string,
  code: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.view");
  const inspector = inspectorOrThrow(code);
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const [overview] = await complianceOverview(ctx, [est.id], today, dbx);
  const inDomain = (r: OverviewRow) => (inspector.domains as string[]).includes(r.obligation.domain);
  const activated = overview!.activated.filter(inDomain),
    pending = overview!.pending.filter(inDomain);
  const documents = await inspectorDocuments(ctx, est.id, inspector, today, dbx);
  return {
    inspector,
    establishment: { id: est.id, name: est.name },
    activated: activated.map((r) => ({ ...r, color: READINESS_COLOR[r.state] })),
    pending,
    /** Manquant = obligation validée et activée sans justificatif valable (rouge). Rien n'est « manquant » dans le référentiel à valider. */
    missing: activated.filter((r) => READINESS_COLOR[r.state] === "rouge"),
    documents,
    haccp: inspector.haccp && hasPermission(ctx, "haccp.view"),
    register: inspector.register && hasPermission(ctx, "team.view"),
    canDownload: hasPermission(ctx, "documents.view"),
  };
}

const ninetyDaysBefore = (today: string) =>
  new Date(Date.parse(`${today}T00:00:00Z`) - 89 * 86_400_000).toISOString().slice(0, 10);

/** Sommaire du dossier (PDF) : organisme, établissement, pièces incluses, manques, rubriques à documenter. */
async function summaryPdf(
  f: SosFile,
  included: { path: string; label: string }[],
  meta: { today: string; author: string; haccpPeriod: { from: string; to: string } | null; external?: boolean },
) {
  const blocks: Block[] = [
    { kind: "title", text: `Dossier de contrôle : ${f.inspector.label}` },
    { kind: "subtitle", text: `${f.establishment.name} · préparé le ${fr(meta.today)} par ${meta.author}` },
    {
      kind: "para",
      bold: true,
      text:
        "Document de travail préparé par ALTAIR. Ce n'est ni une certification, ni une attestation de conformité, ni un avis juridique. " +
        "Les listes ci-dessous sont à valider par un professionnel.",
    },
    { kind: "heading", text: "Organisme" },
    { kind: "para", text: `${f.inspector.role} (description indicative, à valider par un professionnel)` },
    { kind: "para", text: `Droits, délais, sanctions et références officielles : ${TO_DOCUMENT}` },
    { kind: "heading", text: `Pièces incluses (${included.length})` },
    included.length
      ? {
          kind: "table",
          columns: [
            { label: "Fichier", width: 3 },
            { label: "Contenu", width: 2 },
          ],
          rows: included.map((i) => [i.path, i.label]),
        }
      : { kind: "para", text: "Aucune pièce disponible dans ALTAIR pour cet organisme." },
  ];
  if (meta.haccpPeriod)
    blocks.push({
      kind: "para",
      text: `Dossier HACCP : période du ${fr(meta.haccpPeriod.from)} au ${fr(meta.haccpPeriod.to)}.`,
    });
  if (meta.external) {
    // Lien temporaire pour le contrôleur : le sommaire liste les pièces transmises, sans le suivi interne (manques, référentiel à valider).
    return renderPdf(blocks, {
      title: `Dossier de contrôle ${f.inspector.label}`,
      author: "ALTAIR",
      subject: f.establishment.name,
      footer: "ALTAIR · pièces transmises par l'établissement",
    });
  }
  blocks.push({ kind: "heading", text: "Obligations validées par un professionnel" });
  blocks.push(
    f.activated.length
      ? {
          kind: "table",
          columns: [
            { label: "Code", width: 1.4 },
            { label: "Obligation", width: 3 },
            { label: "État", width: 2 },
          ],
          rows: f.activated.map((r) => [
            r.obligation.code,
            r.obligation.title,
            `${READINESS_COLOR_LABEL[r.color]} · ${ITEM_STATE_LABEL[r.state]}`,
          ]),
        }
      : {
          kind: "para",
          text: "Aucune obligation de ces domaines n'est encore validée par un professionnel : ALTAIR ne peut pas dire ce qui manque.",
        },
  );
  if (f.missing.length)
    blocks.push(
      { kind: "heading", text: "Pièces manquantes (obligations validées)" },
      { kind: "list", items: f.missing.map((r) => `${r.obligation.code} · ${r.obligation.title}`) },
    );
  blocks.push({
    kind: "heading",
    text: `Référentiel à valider (${f.inspector.domains.map(domainLabel).join(", ") || "aucun domaine"})`,
  });
  blocks.push(
    f.pending.length
      ? {
          kind: "table",
          columns: [
            { label: "Code", width: 1.4 },
            { label: "Intitulé", width: 3 },
            { label: "État dans ALTAIR", width: 2 },
          ],
          rows: f.pending.map((r) => [r.obligation.code, r.obligation.title, ITEM_STATE_LABEL[r.state]]),
        }
      : { kind: "para", text: "Aucune ligne." },
  );
  if (f.inspector.pieces.length) {
    blocks.push({
      kind: "heading",
      text: `Pièces susceptibles d'être demandées (cahier des charges ALTAIR ${f.inspector.specSection}, à valider)`,
    });
    blocks.push({ kind: "list", items: f.inspector.pieces });
  }
  return renderPdf(blocks, {
    title: `Dossier de contrôle ${f.inspector.label}`,
    author: "ALTAIR",
    subject: f.establishment.name,
    footer: "ALTAIR · document de travail, à valider par un professionnel",
  });
}

/**
 * Dossier ZIP du mode S.O.S. : 00-Sommaire.pdf, documents en cours des catégories de l'organisme, dossier HACCP (90 derniers
 * jours par défaut) et registre du personnel selon les droits. Le plan est calculé et tracé avant l'envoi du premier fichier.
 */
export async function sosDossier(
  ctx: AccessContext,
  establishmentId: string,
  code: string,
  opts: { today: string; author: string; haccpFrom?: string | null; ip?: string | null; external?: boolean },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.view");
  assertPermission(ctx, "documents.view");
  const f = await sosFile(ctx, establishmentId, code, opts.today, dbx);
  const haccpPeriod = f.haccp ? { from: opts.haccpFrom ?? ninetyDaysBefore(opts.today), to: opts.today } : null;
  if (haccpPeriod) {
    const err = dossierPeriodError(haccpPeriod);
    if (err) throw new ComplianceError(err);
  }
  const used = new Set<string>(["00-sommaire.pdf"]);
  const docs = f.documents.filter((d) => d.hasFile);
  const total = docs.reduce((a, d) => a + (d.size ?? 0), 0);
  if (total > MAX_SOS_BYTES)
    throw new ComplianceError("Dossier trop volumineux : téléchargez les pièces une à une depuis Documents.");
  const planned = docs.map((d) => ({
    d,
    path: safeZipName(
      [
        "Documents",
        docCategoryLabel(d.category),
        `${d.title} [${d.id.slice(0, 8)}]${extensionSure(d.fileName, d.mime)}`,
      ],
      used,
    ),
  }));
  // Pièces générées : elles sont produites ici, avant la trace, pour que la trace dise exactement ce que contient l'archive.
  const generated: ZipEntry[] = [];
  const included: { path: string; label: string }[] = [];
  if (haccpPeriod) {
    const h = await haccpDossier(ctx, f.establishment.id, haccpPeriod, new Date(), dbx);
    const name = safeZipName(["HACCP", `dossier-haccp-${haccpPeriod.from}-${haccpPeriod.to}.pdf`], used);
    generated.push({ name, bytes: h.bytes });
    included.push({ path: name, label: "Dossier HACCP généré par ALTAIR" });
  }
  if (f.inspector.duerp) {
    const v = await getDuerpVersion(ctx, f.establishment.id, "latest", dbx);
    if (v) {
      const name = safeZipName(["Prévention", `duerp-version-${v.versionNo}.pdf`], used);
      generated.push({ name, bytes: await duerpPdf(v) });
      included.push({
        path: name,
        label: `DUERP, version ${v.versionNo} publiée (modèle à valider par un professionnel)`,
      });
    }
  }
  if (f.register) {
    const rows = (await personnelRegister(ctx, [f.establishment.id], dbx)).filter((r) => r.c.kind !== "dirigeant");
    const name = safeZipName(["Personnel", `registre-du-personnel-${opts.today}.csv`], used);
    generated.push({
      name,
      bytes: new TextEncoder().encode(
        registerCsv(rows, opts.external || !hasPermission(ctx, "team.sensitive"), !seesCivilStatus(ctx)),
      ),
      compress: true,
    });
    included.push({
      path: name,
      label: `Registre unique du personnel (${rows.length} ligne${rows.length > 1 ? "s" : ""})`,
    });
  }
  for (const p of planned)
    included.push({
      path: p.path,
      label: `${docCategoryLabel(p.d.category)} · ${dueLabel(p.d.due.state, p.d.due.days)}`,
    });
  const summary = await summaryPdf(f, included, {
    today: opts.today,
    author: opts.author,
    haccpPeriod,
    external: opts.external,
  });

  const logged = planned
    .filter((p) => mustLogDownload(p.d.sensitivity))
    .map((p) => ({
      organizationId: ctx.organizationId,
      userId: lecteurReel(ctx),
      source: "sos_zip",
      entityId: p.d.id,
      fileName: p.path.slice(-200),
      sha256: p.d.sha256,
      sensitivity: p.d.sensitivity,
      disposition: "zip",
      ip: opts.ip ?? null,
    }));
  await dbx.transaction(async (tx) => {
    if (logged.length) await tx.insert(schema.fileDownloads).values(logged);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "compliance.sos_dossier",
      entityType: "establishment",
      entityId: f.establishment.id,
      after: {
        inspector: f.inspector.code,
        files: ["00-sommaire.pdf", ...included.map((i) => i.path)],
        haccpPeriod,
        external: !!opts.external,
      },
      ip: opts.ip ?? null,
    });
  });
  const B = schema.businessDocuments;
  async function* entries(): AsyncGenerator<ZipEntry> {
    yield { name: "00-sommaire.pdf", bytes: summary };
    for (const g of generated) yield g;
    for (const p of planned) {
      const [row] = await dbx
        .select({ data: B.data })
        .from(B)
        .where(
          and(eq(B.id, p.d.id), eq(B.organizationId, ctx.organizationId), eq(B.establishmentId, f.establishment.id)),
        );
      if (!row?.data) continue;
      yield { name: p.path, bytes: new Uint8Array(row.data.buffer, row.data.byteOffset, row.data.byteLength) };
    }
  }
  return { file: f, files: ["00-sommaire.pdf", ...included.map((i) => i.path)], entries: entries() };
}
