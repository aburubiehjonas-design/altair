/**
 * Administratif › Fiches de poste (v0.801) : une fiche par métier, écrite depuis un modèle ou importée en PDF. Les salariés
 * concernés se retrouvent par l'intitulé de leur contrat (RH) : rien n'est saisi deux fois. La signature passe par les demandes de
 * signature existantes (Mon espace › Documents) et ne vaut que pour la version signée.
 */
import { rangerParNom } from "@/lib/format/ordre";
import { nomFichier } from "@/lib/format/sans-accent";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { openPdf } from "@/lib/pdf-engine/open-pdf";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  JOB_SHEET_KIND,
  JOB_SHEET_LABEL,
  sheetFooter,
  SHEET_SECTIONS,
  positionKey,
  sheetFor,
  templateByCode,
  templateFor,
  type SheetSections,
} from "@/lib/administratif/job-sheets";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { openFileData, sealFileData } from "@/lib/team/file-crypt";
import { DEFAULT_TEAMS } from "@/lib/team/hr";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { loadEmployer, withCompanyMarks } from "@/lib/services/team/hr-documents";
import { SignatureError } from "@/lib/services/team/signatures-commun";
import { cancelSheetSignatures, sendForSignature, signatureMailReady } from "@/lib/services/team/signatures";
import { DomainError, NotFoundError } from "@/lib/errors";
import { todayParis } from "@/lib/web/scope";

export class JobSheetError extends DomainError {}
export const MAX_SHEET_BYTES = Math.floor(4.5 * 1024 * 1024);

const J = schema.jobSheets;
const line = z.string().trim().min(1).max(300, "Une ligne compte 300 caractères au plus.");
const sectionsSchema = z.object(
  Object.fromEntries(
    SHEET_SECTIONS.map((s) => [s.code, z.array(line).max(20, `${s.label} : 20 lignes au plus.`).default([])]),
  ) as Record<(typeof SHEET_SECTIONS)[number]["code"], z.ZodDefault<z.ZodArray<typeof line>>>,
);
export const jobSheetSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide."),
  title: z.string().trim().min(2, "Indiquez le nom du poste.").max(80, "Nom du poste : 80 caractères au plus."),
  team: z.string().trim().min(1, "Choisissez l'équipe.").max(40),
  positions: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  mission: z.string().trim().max(1200, "Mission : 1 200 caractères au plus.").default(""),
  sections: sectionsSchema.prefault({}),
});
export type JobSheetInput = z.input<typeof jobSheetSchema>;

const columns = {
  id: J.id,
  establishmentId: J.establishmentId,
  title: J.title,
  team: J.team,
  positions: J.positions,
  mission: J.mission,
  sections: J.sections,
  version: J.version,
  pdfName: J.pdfName,
  updatedAt: J.updatedAt,
};
const loadSheets = (ctx: AccessContext, establishmentId: string, dbx: DB) =>
  dbx
    .select(columns)
    .from(J)
    .where(and(eq(J.organizationId, ctx.organizationId), eq(J.establishmentId, establishmentId), isNull(J.archivedAt)))
    .orderBy(asc(J.team), asc(J.title));
type Sheet = Awaited<ReturnType<typeof loadSheets>>[number];

/** Salariés présents ou à venir de l'établissement et intitulé de leur contrat en cours (sinon du prochain). */
export async function staffOf(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB,
  /** Contrat qui part à signer : son poste l'emporte sur celui du contrat en cours (C05-101). */
  contractId?: string | null,
) {
  const E = schema.employees,
    K = schema.employeeContracts;
  const rows = await dbx
    .select({
      id: E.id,
      contractId: K.id,
      firstName: E.firstName,
      lastName: E.lastName,
      email: E.email,
      position: K.position,
      kind: K.kind,
      start: K.startDate,
      end: K.endDate,
    })
    .from(E)
    .innerJoin(K, eq(K.employeeId, E.id))
    .where(and(eq(E.organizationId, ctx.organizationId), eq(E.establishmentId, establishmentId), isNull(E.archivedAt)))
    .orderBy(asc(E.lastName), asc(E.firstName), asc(K.startDate))
    .then((l) =>
      rangerParNom(
        l,
        (x) => x.lastName,
        (x) => x.firstName,
      ),
    );
  const by = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    // Terminé, ou dirigeant non salarié : pas de fiche de poste.
    if ((r.end && r.end < today) || r.kind === "dirigeant") continue;
    // Contrats triés par début : le dernier commencé l'emporte ; un contrat à venir ne remplace pas celui en cours.
    if (!by.has(r.id) || r.start <= today) by.set(r.id, r);
  }
  const chosen = contractId ? rows.find((r) => r.contractId === contractId && r.kind !== "dirigeant") : null;
  if (chosen) by.set(chosen.id, chosen);
  return [...by.values()];
}

export type SignState = "signee" | "a_signer" | "ancienne" | "refusee" | "a_envoyer";
export interface SheetHolder {
  id: string;
  name: string;
  hasEmail: boolean;
  state: SignState;
  signedVersion: number | null;
  signedAt: Date | null;
  requestId: string | null;
}

async function holders(
  ctx: AccessContext,
  sheets: Sheet[],
  establishmentId: string,
  today: string,
  dbx: DB,
  contractId?: string | null,
) {
  const staff = await staffOf(ctx, establishmentId, today, dbx, contractId);
  const S = schema.signatureRequests;
  const now = new Date();
  const requests = staff.length
    ? await dbx
        .select({
          id: S.id,
          employeeId: S.employeeId,
          sheetId: S.jobSheetId,
          version: S.jobSheetVersion,
          status: S.status,
          signedAt: S.signedAt,
          expiresAt: S.expiresAt,
        })
        .from(S)
        .where(
          and(
            eq(S.organizationId, ctx.organizationId),
            eq(S.kind, JOB_SHEET_KIND),
            inArray(
              S.employeeId,
              staff.map((x) => x.id),
            ),
          ),
        )
        .orderBy(desc(S.createdAt))
    : [];
  const by = new Map<string, SheetHolder[]>(sheets.map((s) => [s.id, []]));
  const without = new Map<string, { position: string; count: number }>();
  for (const p of staff) {
    const sheet = sheetFor(p.position, sheets);
    if (!sheet) {
      const k = positionKey(p.position);
      const w = without.get(k) ?? { position: p.position, count: 0 };
      without.set(k, { ...w, count: w.count + 1 });
      continue;
    }
    const mine = requests.filter((r) => r.employeeId === p.id && r.sheetId === sheet.id);
    const signed = mine.find((r) => r.status === "signe") ?? null;
    const current = mine.find((r) => r.version === sheet.version && r.status !== "annule") ?? null;
    const state: SignState =
      signed?.version === sheet.version
        ? "signee"
        : // Lien expiré : la fiche est à renvoyer, elle n'attend plus personne.
          current?.status === "en_attente" && current.expiresAt > now
          ? "a_signer"
          : current?.status === "refuse"
            ? "refusee"
            : signed
              ? "ancienne"
              : "a_envoyer";
    by.get(sheet.id)!.push({
      id: p.id,
      name: `${p.firstName} ${p.lastName}`,
      hasEmail: !!p.email?.trim(),
      state,
      signedVersion: signed?.version ?? null,
      signedAt: signed?.signedAt ?? null,
      requestId: (current ?? signed)?.id ?? null,
    });
  }
  return { by, without: [...without.values()] };
}

/** Fiches de l'établissement ; les salariés et leurs signatures seulement pour qui voit l'équipe. */
export async function listJobSheets(
  ctx: AccessContext,
  establishmentId: string,
  today = todayParis(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const sheets = await loadSheets(ctx, est.id, dbx);
  if (!hasPermission(ctx, "team.view"))
    return { sheets: sheets.map((s) => ({ ...s, holders: null as SheetHolder[] | null })), without: [] };
  const { by, without } = await holders(ctx, sheets, est.id, today, dbx);
  return { sheets: sheets.map((s) => ({ ...s, holders: by.get(s.id)! as SheetHolder[] | null })), without };
}
export type JobSheetRow = Awaited<ReturnType<typeof listJobSheets>>["sheets"][number];

async function mustSheet(ctx: AccessContext, id: string, dbx: DB, retired = false) {
  const [s] = z.string().uuid().safeParse(id).success
    ? await dbx
        .select(columns)
        .from(J)
        .where(
          and(eq(J.id, id), eq(J.organizationId, ctx.organizationId), (retired ? isNotNull : isNull)(J.archivedAt)),
        )
    : [];
  if (!s) throw new NotFoundError("Fiche de poste introuvable.");
  await requireEstablishment(ctx, s.establishmentId, dbx);
  return s;
}

export async function getJobSheet(ctx: AccessContext, id: string, today = todayParis(), dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.view");
  const s = await mustSheet(ctx, id, dbx);
  if (!hasPermission(ctx, "team.view")) return { ...s, holders: null, moved: [], mailReady: true };
  // Toutes les fiches comptent : un intitulé rattaché à une autre fiche ne doit pas apparaître ici.
  const all = await loadSheets(ctx, s.establishmentId, dbx);
  const { by } = await holders(ctx, all, s.establishmentId, today, dbx);
  const [moved, mailReady] = await Promise.all([movedAway(ctx, s, all, today, dbx), signatureMailReady(ctx, dbx)]);
  return { ...s, holders: by.get(s.id) ?? [], moved, mailReady };
}

/**
 * Salariés qui ont encore cette fiche à signer alors qu'aucun de leurs contrats, en cours ou à venir, ne porte ce poste
 * (C05-153). Un contrat à venir compte : sa fiche part avec lui, avant le changement (C05-101).
 */
async function movedAway(ctx: AccessContext, sheet: Sheet, all: Sheet[], today: string, dbx: DB) {
  const R = schema.signatureRequests,
    E = schema.employees,
    K = schema.employeeContracts;
  const rows = await dbx
    .select({ id: E.id, firstName: E.firstName, lastName: E.lastName, position: K.position, end: K.endDate })
    .from(R)
    .innerJoin(E, eq(E.id, R.employeeId))
    .leftJoin(K, eq(K.employeeId, E.id))
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.jobSheetId, sheet.id),
        eq(R.status, "en_attente"),
        gt(R.expiresAt, new Date()),
        isNull(E.archivedAt),
      ),
    )
    .orderBy(asc(E.lastName), asc(E.firstName))
    .then((l) =>
      rangerParNom(
        l,
        (x) => x.lastName,
        (x) => x.firstName,
      ),
    );
  const still = new Set(
    rows.filter((r) => (!r.end || r.end >= today) && sheetFor(r.position, all)?.id === sheet.id).map((r) => r.id),
  );
  const names = new Map(rows.filter((r) => !still.has(r.id)).map((r) => [r.id, `${r.firstName} ${r.lastName}`]));
  return [...names].map(([id, name]) => ({ id, name }));
}

/** Une écriture de fiche à la fois par établissement : sans lui, deux enregistrements simultanés créent la fiche en double. */
const lockSheets = (tx: DB, establishmentId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`fiches-poste:${establishmentId}`}))`);

/** Un intitulé de contrat ne renvoie qu'à une fiche : sinon on ne saurait pas laquelle faire signer. */
async function assertFree(
  ctx: AccessContext,
  est: string,
  v: { title: string; positions: string[] },
  id: string | null,
  dbx: DB,
) {
  const others = (await loadSheets(ctx, est, dbx)).filter((s) => s.id !== id);
  if (others.some((s) => positionKey(s.title) === positionKey(v.title)))
    throw new JobSheetError(`Une fiche « ${v.title} » existe déjà.`);
  for (const p of v.positions) {
    const taken = others.find((s) => s.positions.some((x) => positionKey(x) === positionKey(p)));
    if (taken) throw new JobSheetError(`Le poste « ${p} » est déjà rattaché à la fiche « ${taken.title} ».`);
  }
}

/**
 * Crée (sans id) ou modifie une fiche écrite. La version n'augmente que si le texte lu par le salarié change. Une demande encore
 * en attente est alors annulée : le salarié signait l'ancien texte, puis devait recommencer (C05-151).
 */
export async function saveJobSheet(
  ctx: AccessContext,
  input: JobSheetInput,
  id: string | null = null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const v = jobSheetSchema.parse(input);
  const est = await requireEstablishment(ctx, v.establishmentId, dbx);
  const seen = id ? await mustSheet(ctx, id, dbx) : null;
  const sections = v.sections as SheetSections;
  if (!seen?.pdfName && !v.mission && !SHEET_SECTIONS.some((s) => sections[s.code]?.length))
    throw new JobSheetError("Écrivez au moins la mission ou une ligne.");
  const text = (s: { title: string; mission: string; sections: SheetSections }) =>
    JSON.stringify([s.title, s.mission, SHEET_SECTIONS.map((x) => s.sections[x.code] ?? [])]);
  const data = { title: v.title, team: v.team, positions: v.positions, mission: v.mission, sections };
  return dbx.transaction(async (tx) => {
    const at = seen?.establishmentId ?? est.id;
    await lockSheets(tx, at);
    // Relue sous le verrou : deux textes différents ne portent jamais le même numéro de version.
    const before = seen ? await mustSheet(ctx, seen.id, tx) : null;
    await assertFree(ctx, at, v, id, tx);
    const changed =
      !!before && !before.pdfName && text(before) !== text({ title: v.title, mission: v.mission, sections });
    const [row] = before
      ? await tx
          .update(J)
          // La date est imprimée à côté du numéro de version : elle ne bouge qu'avec lui, comme sur l'exemplaire signé (C05-074).
          .set({ ...data, ...(changed ? { version: before.version + 1, updatedAt: new Date() } : {}) })
          .where(and(eq(J.id, before.id), eq(J.organizationId, ctx.organizationId)))
          .returning({ id: J.id, version: J.version })
      : await tx
          .insert(J)
          .values({ ...data, organizationId: ctx.organizationId, establishmentId: est.id, createdBy: ctx.userId })
          .returning({ id: J.id, version: J.version });
    const cancelled = changed ? await cancelSheetSignatures(ctx, before.id, tx) : 0;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: before ? "job_sheet.update" : "job_sheet.create",
      entityType: "job_sheet",
      entityId: row!.id,
      ...(before
        ? {
            before: {
              title: before.title,
              version: before.version,
              mission: before.mission,
              sections: before.sections,
            },
          }
        : {}),
      after: { title: v.title, version: row!.version },
    });
    return { ...row!, cancelled };
  });
}

/** Crée en une fois les fiches des postes de l'équipe qui ont un modèle et pas encore de fiche. */
export async function createMissingSheets(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  assertPermission(ctx, "team.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    await lockSheets(tx, est.id);
    const { sheets, without } = await listJobSheets(ctx, est.id, todayParis(), tx);
    const taken = new Set(sheets.flatMap((s) => [s.title, ...s.positions]).map(positionKey));
    const created: string[] = [];
    for (const w of without) {
      const t = templateFor(w.position);
      if (!t || taken.has(positionKey(t.title))) continue;
      await createFromTemplate(ctx, est.id, t.code, taken, tx);
      for (const p of [t.title, ...t.positions]) taken.add(positionKey(p));
      created.push(t.title);
    }
    return created;
  });
}

async function createFromTemplate(
  ctx: AccessContext,
  establishmentId: string,
  code: string,
  taken: Set<string>,
  dbx: DB,
) {
  const t = templateByCode(code);
  if (!t) throw new JobSheetError("Modèle introuvable.");
  return saveJobSheet(
    ctx,
    {
      establishmentId,
      title: t.title,
      team: t.team,
      positions: t.positions.filter((p) => !taken.has(positionKey(p))),
      mission: t.mission,
      sections: Object.fromEntries(SHEET_SECTIONS.map((s) => [s.code, [...t.sections[s.code]]])),
    },
    null,
    dbx,
  );
}

/** Fiche déjà faite ailleurs : le PDF est gardé tel quel (chiffré) et c'est lui qui part à signer. */
export async function importJobSheet(
  ctx: AccessContext,
  input: { establishmentId: string; title: string; team: string; positions: string[] },
  file: { fileName: string; bytes: Uint8Array },
  id: string | null = null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const v = jobSheetSchema.parse(input);
  const est = await requireEstablishment(ctx, v.establishmentId, dbx);
  const seen = id ? await mustSheet(ctx, id, dbx) : null;
  if (!file.bytes.length) throw new JobSheetError("Choisissez le PDF de la fiche.");
  if (file.bytes.length > MAX_SHEET_BYTES) throw new JobSheetError("Fichier trop lourd : 4,5 Mo au maximum.");
  try {
    // Relu dès maintenant : un PDF protégé ou abîmé bloquerait au moment de signer.
    await openPdf(file.bytes);
  } catch {
    throw new JobSheetError(
      "Ce PDF est abîmé ou protégé, il ne peut pas être signé. Ouvrez-le, faites « Imprimer » puis « Enregistrer en PDF », et importez cette copie.",
    );
  }
  const pdfName = file.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-120) || "fiche-de-poste.pdf";
  const data = {
    title: v.title,
    team: v.team,
    positions: v.positions,
    mission: "",
    sections: {},
    pdf: sealFileData(file.bytes),
    pdfName,
  };
  return dbx.transaction(async (tx) => {
    const at = seen?.establishmentId ?? est.id;
    await lockSheets(tx, at);
    // Relue sous le verrou : deux textes différents ne portent jamais le même numéro de version.
    const before = seen ? await mustSheet(ctx, seen.id, tx) : null;
    await assertFree(ctx, at, v, id, tx);
    const [row] = before
      ? await tx
          .update(J)
          .set({ ...data, version: before.version + 1, updatedAt: new Date() })
          .where(and(eq(J.id, before.id), eq(J.organizationId, ctx.organizationId)))
          .returning({ id: J.id })
      : await tx
          .insert(J)
          .values({ ...data, organizationId: ctx.organizationId, establishmentId: est.id, createdBy: ctx.userId })
          .returning({ id: J.id });
    const cancelled = before ? await cancelSheetSignatures(ctx, before.id, tx) : 0;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "job_sheet.import",
      entityType: "job_sheet",
      entityId: row!.id,
      after: { title: v.title, fileName: pdfName, size: file.bytes.length },
    });
    return { ...row!, cancelled };
  });
}

/** Retire une fiche (archivée) : les exemplaires signés restent au dossier des salariés, les demandes en attente sont annulées. */
export async function archiveJobSheet(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const s = await mustSheet(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(J)
      .set({ archivedAt: new Date() })
      .where(and(eq(J.id, s.id), eq(J.organizationId, ctx.organizationId)));
    const cancelled = await cancelSheetSignatures(ctx, s.id, tx);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "job_sheet.archive",
      entityType: "job_sheet",
      entityId: s.id,
      after: { title: s.title, cancelled },
    });
  });
}

/** Fiches retirées, les plus récentes d'abord. */
export async function retiredSheets(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select({ id: J.id, title: J.title, team: J.team, archivedAt: J.archivedAt })
    .from(J)
    .where(and(eq(J.organizationId, ctx.organizationId), eq(J.establishmentId, est.id), isNotNull(J.archivedAt)))
    .orderBy(desc(J.archivedAt))
    .limit(50);
}

/** Remet une fiche retirée, avec sa version et ses signatures ; refusé si une autre fiche a pris le poste entre-temps. */
export async function restoreJobSheet(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const s = await mustSheet(ctx, id, dbx, true);
  await dbx.transaction(async (tx) => {
    await lockSheets(tx, s.establishmentId);
    await assertFree(ctx, s.establishmentId, s, s.id, tx);
    await tx
      .update(J)
      .set({ archivedAt: null })
      .where(and(eq(J.id, s.id), eq(J.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "job_sheet.restore",
      entityType: "job_sheet",
      entityId: s.id,
      after: { title: s.title },
    });
  });
  return { title: s.title };
}

async function sheetPdf(
  ctx: AccessContext,
  s: Sheet,
  employee: { firstName: string; lastName: string } | null,
  dbx: DB,
) {
  const { employer, company, establishment } = await loadEmployer(ctx, s.establishmentId, dbx);
  const fileName = `fiche-de-poste-${nomFichier(s.title)}${employee ? `-${nomFichier(`${employee.firstName}-${employee.lastName}`)}` : ""}.pdf`;
  if (s.pdfName) {
    const [f] = await dbx
      .select({ pdf: J.pdf })
      .from(J)
      .where(and(eq(J.id, s.id), eq(J.organizationId, ctx.organizationId)));
    return { bytes: new Uint8Array(openFileData(f!.pdf!)), fileName, employer };
  }
  const updated = s.updatedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
  const blocks: Block[] = [
    { kind: "title", text: s.title },
    { kind: "subtitle", text: `Fiche de poste · ${s.team} · version ${s.version}, mise à jour le ${updated}` },
    {
      kind: "para",
      text: [employer.establishmentName, employer.address].filter(Boolean).join(", "),
      align: "center",
      size: 9,
    },
    ...(s.mission ? [{ kind: "para" as const, text: s.mission }] : []),
    ...SHEET_SECTIONS.flatMap((x): Block[] => {
      const items = (s.sections as SheetSections)[x.code] ?? [];
      return items.length
        ? [
            { kind: "heading", text: x.label },
            { kind: "list", items },
          ]
        : [];
    }),
    { kind: "space", size: 6 },
    { kind: "para", text: sheetFooter(establishment.idcc), size: 8 },
    {
      kind: "signatures",
      left: ["L'Employeur", employer.representativeName ?? "", employer.representativeTitle ?? ""],
      right: ["Le salarié", employee ? `${employee.firstName} ${employee.lastName}` : "Nom, date et signature"],
    },
  ];
  // Signature et tampon de l'employeur seulement sur l'exemplaire d'un salarié, jamais sur un modèle vierge.
  const marked = employee ? (await withCompanyMarks(ctx.organizationId, company.id, blocks, {}, dbx)).blocks : blocks;
  const bytes = await renderPdf(marked, {
    title: `${JOB_SHEET_LABEL} · ${s.title}`,
    author: employer.companyName,
    footer: `${employer.companyName} · ${JOB_SHEET_LABEL} · ${s.title}`,
  });
  return { bytes, fileName, employer };
}

/** PDF à lire, imprimer ou télécharger (sans nom de salarié). */
export async function jobSheetPdf(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.view");
  const s = await mustSheet(ctx, id, dbx);
  const { bytes, fileName } = await sheetPdf(ctx, s, null, dbx);
  return { bytes, fileName };
}

/** Envoie la fiche à signer à un salarié dont le contrat porte ce poste. */
export async function sendJobSheet(
  ctx: AccessContext,
  id: string,
  employeeId: string,
  dbx: DB = defaultDb,
  today = todayParis(),
  contractId?: string | null,
) {
  assertPermission(ctx, "team.manage");
  const s = await mustSheet(ctx, id, dbx);
  const all = await loadSheets(ctx, s.establishmentId, dbx);
  const p = (await staffOf(ctx, s.establishmentId, today, dbx, contractId)).find((x) => x.id === employeeId);
  if (!p || sheetFor(p.position, all)?.id !== s.id)
    throw new JobSheetError("Ce salarié n'a pas ce poste sur son contrat en cours.");
  const { bytes, fileName, employer } = await sheetPdf(ctx, s, p, dbx);
  return sendForSignature(
    ctx,
    p.id,
    {
      bytes,
      fileName,
      info: {
        title: `${JOB_SHEET_LABEL} · ${s.title}, version ${s.version}`,
        companyName: employer.companyName,
        representative: employer.representativeName || employer.companyName,
        establishmentId: s.establishmentId,
        email: p.email,
        firstName: p.firstName,
      },
    },
    { kind: JOB_SHEET_KIND, label: JOB_SHEET_LABEL, jobSheet: { id: s.id, version: s.version } },
    dbx,
  );
}

/**
 * Envoi groupé à signer : un envoi refusé (adresse, limite d'e-mails) n'arrête pas les suivants et ne cache pas ceux qui sont
 * partis. Rien n'est parti : l'erreur remonte telle quelle.
 */
export async function sendEach<T>(rows: readonly T[], nameOf: (x: T) => string, send: (x: T) => Promise<unknown>) {
  const left: string[] = [],
    errors: SignatureError[] = [];
  let sent = 0;
  for (const x of rows)
    try {
      await send(x);
      sent++;
    } catch (e) {
      if (!(e instanceof SignatureError)) throw e;
      errors.push(e);
      left.push(nameOf(x));
    }
  if (errors[0] && !sent) throw errors[0];
  return { sent, left, why: errors[0]?.message ?? null };
}
/** « Pas envoyé à Noa. Limite d'envoi… » ; vide quand tout est parti. */
export const leftText = (r: { left: string[]; why: string | null }) =>
  r.left.length ? ` Pas envoyé à ${r.left.join(", ")}. ${r.why}` : "";

/** Envoie la fiche à tous les salariés du poste qui n'ont ni signé ni reçu la version en cours. */
export async function sendJobSheetToAll(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const s = await getJobSheet(ctx, id, todayParis(), dbx);
  const due = (s.holders ?? []).filter((h) => h.state === "a_envoyer" || h.state === "ancienne");
  const noMail = due.filter((h) => !h.hasEmail).map((h) => h.name);
  const r = await sendEach(
    due.filter((x) => x.hasEmail),
    (h) => h.name,
    (h) => sendJobSheet(ctx, id, h.id, dbx),
  );
  return { ...r, noMail };
}

/** Contrat initial, ou avenant dont le poste n'est pas celui du contrat qu'il modifie. */
async function positionIsNew(ctx: AccessContext, employeeId: string, contractId: string, dbx: DB) {
  const K = schema.employeeContracts;
  const list = await dbx
    .select({ id: K.id, amendsId: K.amendsId, position: K.position })
    .from(K)
    .where(and(eq(K.organizationId, ctx.organizationId), eq(K.employeeId, employeeId)));
  const contract = list.find((k) => k.id === contractId);
  const amended = contract?.amendsId ? list.find((k) => k.id === contract.amendsId) : null;
  return !amended || positionKey(amended.position) !== positionKey(contract!.position);
}

/**
 * À l'embauche (contrat envoyé à signer) : la fiche du poste part avec, si elle existe et n'est pas déjà signée ou en attente.
 * Nouveau poste à venir : c'est la fiche du contrat envoyé, pas celle du poste d'aujourd'hui.
 * Avenant : la fiche ne part que si le poste change (C05-103), pas pour un changement d'heures ou de salaire.
 * Renvoie le titre de la fiche envoyée, sinon null.
 */
export async function sendSheetWithContract(
  ctx: AccessContext,
  employeeId: string,
  dbx: DB = defaultDb,
  contractId?: string | null,
): Promise<string | null> {
  assertPermission(ctx, "team.manage");
  const [e] = await dbx
    .select({ est: schema.employees.establishmentId })
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) return null;
  await requireEstablishment(ctx, e.est, dbx);
  if (contractId && !(await positionIsNew(ctx, employeeId, contractId, dbx))) return null;
  const sheets = await loadSheets(ctx, e.est, dbx);
  if (!sheets.length) return null;
  const { by } = await holders(ctx, sheets, e.est, todayParis(), dbx, contractId);
  for (const s of sheets) {
    const h = by.get(s.id)!.find((x) => x.id === employeeId);
    if (!h) continue;
    if (h.state !== "a_envoyer" && h.state !== "ancienne") return null;
    await sendJobSheet(ctx, s.id, employeeId, dbx, todayParis(), contractId);
    return s.title;
  }
  return null;
}

/** Équipes et intitulés proposés dans le formulaire : ceux du restaurant d'abord. */
export async function sheetChoices(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  if (!hasPermission(ctx, "team.view")) return { teams: [...DEFAULT_TEAMS] as string[], positions: [] as string[] };
  const [staff, teams] = await Promise.all([
    staffOf(ctx, est.id, todayParis(), dbx),
    dbx
      .selectDistinct({ team: schema.employees.team })
      .from(schema.employees)
      .where(
        and(
          eq(schema.employees.organizationId, ctx.organizationId),
          eq(schema.employees.establishmentId, est.id),
          isNull(schema.employees.archivedAt),
        ),
      ),
  ]);
  return {
    teams: [...new Set([...teams.map((t) => t.team).sort((a, b) => a.localeCompare(b, "fr")), ...DEFAULT_TEAMS])],
    positions: [...new Map(staff.map((x) => [positionKey(x.position), x.position])).values()],
  };
}
