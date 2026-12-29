/** Mentions de l'employeur, signature, paraphe et tampon de la société, et leur pose sur un document. */
import { moveMark } from "@/lib/services/compliance/demenagement";
import { fusionner } from "@/lib/web/saisie-fusion";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { type Block } from "@/lib/documents/pdf";
import { codePostalSerre } from "@/lib/contact";
import { apeField, siretField } from "@/lib/structure/identifiers-champs";
import { changerMentionsRestaurant, estChampRestaurant } from "@/lib/team/mentions-restaurant";
import { mentionInvraisemblable } from "@/lib/team/mentions-controle";
import {
  DrawnSignatureError,
  cleanInitials,
  initialsOf,
  parseDrawnSignature,
  parseStampImage,
  withEmployerSignature,
} from "@/lib/documents/drawn-signature";
import { avantComme, writeAudit } from "@/lib/services/core/audit";
import { coversCompany, requireWholeCompany } from "@/lib/services/core/scope";
import { sameSigner } from "@/lib/team/signataire";

import { HrDocumentError, getEmployer, loadEmployer, type DocOptions } from "@/lib/services/team/hr-documents-commun";

const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
export const employerSchema = z.object({
  representativeName: opt(120),
  representativeTitle: opt(80),
  urssaf: opt(80),
  representativeCivility: z
    .enum(["Monsieur", "Madame", ""])
    .optional()
    .nullable()
    .transform((v) => v || null),
  rcsCity: opt(60),
  urssafNumber: opt(40),
  mobilityArea: opt(200),
  pensionFund: opt(120),
  healthInsurer: opt(120),
  welfareFund: opt(120),
  occupationalHealth: opt(160),
  // v0.338 : codes demandés par le fichier DPAE officiel (code URSSAF et code du service de santé au travail, 3 caractères chacun).
  urssafCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^([0-9A-Z]{3})?$/, "Code URSSAF : 3 caractères.")
    .optional()
    .nullable()
    .transform((v) => v || null),
  occupationalHealthCode: z
    .string()
    .trim()
    .regex(/^(\d{3})?$/, "Code du service de santé au travail : 3 chiffres.")
    .optional()
    .nullable()
    .transform((v) => v || null),
  /** Caméras dans l'établissement (RH-003) : « non » retire la clause vidéo des contrats ALTAIR. */
  videoSurveillance: z
    .enum(["oui", "non", ""])
    .optional()
    .nullable()
    .transform((v) => v || null),
  siret: siretField,
  apeCode: apeField,
  addressLine: opt(160),
  postalCode: opt(10).transform(codePostalSerre),
  city: opt(80),
});

/** Mentions employeur : représentant et caisses (société), SIRET, APE et adresse (établissement). */
export async function updateEmployer(
  ctx: AccessContext,
  establishmentId: string,
  input: z.input<typeof employerSchema>,
  dbx: DB = defaultDb,
  opts: {
    keepEstablishment?: boolean;
    /** Champs que la personne n'a pas touchés : ils gardent la valeur enregistrée entre-temps (C07-017). */
    untouched?: ReadonlySet<string>;
  } = {},
) {
  assertPermission(ctx, "team.manage");
  const { company: owner } = await getEmployer(ctx, establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    // Société verrouillée avant la lecture : deux fiches enregistrées en même temps s'ajoutent au lieu de s'écraser.
    await tx
      .select({ id: schema.companies.id })
      .from(schema.companies)
      .where(and(eq(schema.companies.id, owner.id), eq(schema.companies.organizationId, ctx.organizationId)))
      .for("no key update");
    const { establishment, company, employer } = await loadEmployer(ctx, establishmentId, tx);
    const merged = fusionner(
      input,
      {
        ...employer,
        addressLine: establishment.addressLine,
        postalCode: establishment.postalCode,
        city: establishment.city,
      },
      opts.untouched ?? new Set(),
    );
    // v0.286 : depuis Réglages › Mes restaurants, SIRET, APE et adresse se saisissent dans la fiche de l'établissement : on les garde.
    const v = employerSchema.parse(
      opts.keepEstablishment
        ? {
            ...merged,
            siret: establishment.siret ?? "",
            apeCode: establishment.apeCode ?? "",
            addressLine: establishment.addressLine ?? "",
            postalCode: establishment.postalCode ?? "",
            city: establishment.city ?? "",
          }
        : merged,
    );
    // Code tronqué : la déclaration d'embauche et les jours fériés du département en dépendent (C02-302).
    if (v.postalCode && v.postalCode !== establishment.postalCode && !/^\d{5}$/.test(v.postalCode))
      throw new z.ZodError([
        { code: "custom", path: ["postalCode"], message: "Code postal : 5 chiffres.", input: undefined },
      ]);
    const invraisemblable = mentionInvraisemblable(v, { ...employer });
    if (invraisemblable) throw new HrDocumentError(invraisemblable);
    const { siret, apeCode, addressLine, postalCode, city, ...hr } = v;
    // Les clés hors de ce formulaire (adresse du siège remplie depuis le SIRET, v0.282) sont conservées ; un champ vidé est retiré.
    const hrSettings = { ...(company.hrSettings ?? {}) } as Record<string, unknown>;
    const shared = Object.entries(hr).filter(([k]) => !estChampRestaurant(k));
    for (const [k, x] of shared) {
      if (x === null) delete hrSettings[k];
      else hrSettings[k] = x;
    }
    // C07-110 : URSSAF, santé au travail, secteur et caméras valent pour ce restaurant seulement.
    const own = changerMentionsRestaurant(company.hrSettings, establishment, hr);
    const restaurants = { ...company.hrSettings?.restaurants, [establishment.id]: own };
    if (!Object.keys(own).length) delete restaurants[establishment.id];
    if (Object.keys(restaurants).length) hrSettings.restaurants = restaurants;
    // Les autres mentions valent pour toute la société ; l'adresse et le SIRET, seulement pour cet établissement (C13-022).
    const whole = await coversCompany(ctx, company.id, tx);
    const shown: Record<string, unknown> = { ...employer };
    const changed = shared.some(([k, x]) => (x ?? "") !== (shown[k] ?? ""));
    if (!whole && changed) await requireWholeCompany(ctx, company.id, tx);
    await tx
      .update(schema.companies)
      .set({ hrSettings: hrSettings as NonNullable<typeof company.hrSettings> })
      .where(eq(schema.companies.id, company.id));
    await tx
      .update(schema.establishments)
      .set({ siret, apeCode, addressLine, postalCode, city })
      .where(eq(schema.establishments.id, establishment.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employer.update",
      entityType: "establishment",
      entityId: establishment.id,
      before: avantComme(
        {
          ...employer,
          siret: establishment.siret,
          apeCode: establishment.apeCode,
          addressLine: establishment.addressLine,
          postalCode: establishment.postalCode,
          city: establishment.city,
        },
        v,
      ),
      after: { ...v, ...moveMark(establishment, { addressLine, postalCode, city }) },
    });
  });
}

/* ── Signature de l'employeur (v0.101) ──────────────────────────────────── */

/** Signature tracée une fois par le représentant : apposée automatiquement sur tous les documents RH générés de la société.
 *  v0.286 : paraphe (initiales) et tampon de la société en plus, réglés dans Réglages › Mes restaurants. */
export async function employerSignatureInfo(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  const { company, employer } = await getEmployer(ctx, establishmentId, dbx);
  const T = schema.employerSignatures;
  const [r] = await dbx
    .select({
      png: T.png,
      signerName: T.signerName,
      initials: T.initials,
      stamp: T.stamp,
      stampMime: T.stampMime,
      updatedAt: T.updatedAt,
    })
    .from(T)
    .where(and(eq(T.companyId, company.id), eq(T.organizationId, ctx.organizationId)));
  // Le président ou le gérant a changé : l'ancienne signature et l'ancien paraphe ne servent plus (C07-037).
  const current = !r || sameSigner(r.signerName, employer.representativeName);
  const signerName = current ? (r?.signerName ?? employer.representativeName ?? null) : employer.representativeName;
  return {
    dataUrl: r?.png && current ? `data:image/png;base64,${Buffer.from(r.png).toString("base64")}` : null,
    signerName,
    /** Ancien signataire dont la signature n'est plus apposée : le nouveau doit tracer la sienne. */
    replacedSigner: r?.png && !current ? r.signerName : null,
    representativeName: employer.representativeName ?? null,
    representativeTitle: employer.representativeTitle ?? null,
    initials: (current ? r?.initials : null) ?? initialsOf(signerName),
    initialsCustom: current && !!r?.initials,
    /** Paraphe repris si la case est vidée (C07-134) : jamais le paraphe choisi. */
    autoInitials: initialsOf(signerName),
    stampDataUrl:
      r?.stamp && r.stampMime ? `data:${r.stampMime};base64,${Buffer.from(r.stamp).toString("base64")}` : null,
    updatedAt: r?.updatedAt ?? null,
  };
}

/** Ligne de la société créée au besoin (le tampon ou le paraphe peuvent précéder la signature). */
async function upsertEmployerMarks(
  ctx: AccessContext,
  establishmentId: string,
  marks: Partial<typeof schema.employerSignatures.$inferInsert>,
  audit: { action: string; after: Record<string, unknown> },
  dbx: DB,
) {
  assertPermission(ctx, "team.manage");
  const { company, employer } = await getEmployer(ctx, establishmentId, dbx);
  await requireWholeCompany(ctx, company.id, dbx);
  if (!employer.representativeName)
    throw new HrDocumentError("Renseignez d'abord le nom du président ou du gérant qui signe.");
  const T = schema.employerSignatures;
  await dbx.transaction(async (tx) => {
    // Première marque du nouveau signataire : celles de l'ancien partent, le tampon (celui de la société) reste.
    const [prev] = await tx
      .select({ signerName: T.signerName })
      .from(T)
      .where(and(eq(T.companyId, company.id), eq(T.organizationId, ctx.organizationId)))
      .for("update");
    const personal = "png" in marks || "initials" in marks;
    const set =
      personal && prev && !sameSigner(prev.signerName, employer.representativeName)
        ? { png: null, initials: null, signerName: employer.representativeName!, ...marks }
        : marks;
    await tx
      .insert(T)
      .values({
        organizationId: ctx.organizationId,
        companyId: company.id,
        signerName: employer.representativeName!,
        updatedBy: ctx.userId,
        ...set,
      })
      .onConflictDoUpdate({ target: T.companyId, set: { ...set, updatedBy: ctx.userId, updatedAt: new Date() } });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: audit.action,
      entityType: "company",
      entityId: company.id,
      after: audit.after,
    });
  });
}

export async function saveEmployerSignature(
  ctx: AccessContext,
  establishmentId: string,
  drawing: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const { employer } = await getEmployer(ctx, establishmentId, dbx);
  let png: Uint8Array | null;
  try {
    png = parseDrawnSignature(drawing);
  } catch (e) {
    throw new HrDocumentError(e instanceof DrawnSignatureError ? e.message : "Signature illisible.");
  }
  if (!png) throw new HrDocumentError("Tracez la signature dans le cadre.");
  await upsertEmployerMarks(
    ctx,
    establishmentId,
    { png: Buffer.from(png), signerName: employer.representativeName ?? "" },
    { action: "employer.signature_set", after: { signerName: employer.representativeName, bytes: png.length } },
    dbx,
  );
}

/** Paraphe du signataire (vide : initiales automatiques du nom). */
export async function saveEmployerInitials(
  ctx: AccessContext,
  establishmentId: string,
  raw: string,
  dbx: DB = defaultDb,
) {
  let initials: string | null;
  try {
    initials = cleanInitials(raw);
  } catch (e) {
    throw new HrDocumentError(e instanceof DrawnSignatureError ? e.message : "Paraphe invalide.");
  }
  await upsertEmployerMarks(
    ctx,
    establishmentId,
    { initials },
    { action: "employer.initials_set", after: { initials } },
    dbx,
  );
}

/** Tampon de la société : image PNG ou JPEG (300 Ko au plus), apposé à côté de la signature. */
export async function saveEmployerStamp(
  ctx: AccessContext,
  establishmentId: string,
  dataUrl: string,
  dbx: DB = defaultDb,
) {
  let img: ReturnType<typeof parseStampImage>;
  try {
    img = parseStampImage(dataUrl);
  } catch (e) {
    throw new HrDocumentError(e instanceof DrawnSignatureError ? e.message : "Tampon illisible.");
  }
  if (!img) throw new HrDocumentError("Choisissez l'image du tampon.");
  await upsertEmployerMarks(
    ctx,
    establishmentId,
    { stamp: Buffer.from(img.bytes), stampMime: img.mime },
    { action: "employer.stamp_set", after: { bytes: img.bytes.length, mime: img.mime } },
    dbx,
  );
}

async function clearEmployerMark(ctx: AccessContext, establishmentId: string, what: "signature" | "stamp", dbx: DB) {
  assertPermission(ctx, "team.manage");
  const { company } = await getEmployer(ctx, establishmentId, dbx);
  await requireWholeCompany(ctx, company.id, dbx);
  const T = schema.employerSignatures;
  const mine = and(eq(T.companyId, company.id), eq(T.organizationId, ctx.organizationId));
  await dbx.transaction(async (tx) => {
    const done = await tx
      .update(T)
      .set(
        what === "signature"
          ? { png: null, updatedBy: ctx.userId, updatedAt: new Date() }
          : { stamp: null, stampMime: null, updatedBy: ctx.userId, updatedAt: new Date() },
      )
      .where(mine)
      .returning({ id: T.id });
    if (done.length)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: what === "signature" ? "employer.signature_delete" : "employer.stamp_delete",
        entityType: "company",
        entityId: company.id,
      });
  });
}

export const deleteEmployerSignature = (ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) =>
  clearEmployerMark(ctx, establishmentId, "signature", dbx);
export const deleteEmployerStamp = (ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) =>
  clearEmployerMark(ctx, establishmentId, "stamp", dbx);

/** Signature et tampon de l'employeur (enregistrés une fois) apposés sur le bloc « L'Employeur » d'un document. */
export async function withCompanyMarks(
  organizationId: string,
  companyId: string,
  blocks: Block[],
  options: DocOptions = {},
  dbx: DB = defaultDb,
) {
  const ES = schema.employerSignatures;
  const [found] = await dbx
    .select({ png: ES.png, stamp: ES.stamp, stampMime: ES.stampMime, initials: ES.initials, signerName: ES.signerName })
    .from(ES)
    .where(and(eq(ES.companyId, companyId), eq(ES.organizationId, organizationId)));
  const [company] = await dbx
    .select({ hr: schema.companies.hrSettings })
    .from(schema.companies)
    .where(and(eq(schema.companies.id, companyId), eq(schema.companies.organizationId, organizationId)));
  const now = company?.hr?.representativeName;
  // Jamais la signature ni le paraphe d'un ancien représentant sous le nom du nouveau (C07-037).
  const sig =
    found && !sameSigner(found.signerName, now) ? { ...found, png: null, initials: null, signerName: now! } : found;
  // v0.286 : tampon de la société et emplacements glissés à l'écran avant « Signer et tamponner ».
  const num = (v: string | undefined) => {
    const n = Number(v);
    return v && Number.isFinite(n) ? n : 0;
  };
  const marked = withEmployerSignature(blocks, sig?.png ? new Uint8Array(sig.png) : null, new Date(), {
    stamp:
      sig?.stamp && sig.stampMime && options.noStamp !== "1"
        ? { bytes: new Uint8Array(sig.stamp), mime: sig.stampMime }
        : null,
    signatureOffset: { dx: num(options.sigDx), dy: num(options.sigDy) },
    stampOffset: { dx: num(options.stampDx), dy: num(options.stampDy) },
  });
  return { blocks: marked, sig };
}
