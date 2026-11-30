/**
 * Générateur d'affichages (§15.10, v0.94, ADR-104).
 *
 * Règles (CLAUDE.md) :
 * - assertPermission (compliance.view pour lire et imprimer, compliance.manage pour écrire), filtrage organization_id,
 *   requireEstablishment, writeAudit pour toute écriture.
 * - Catalogue « à valider par un professionnel » (src/lib/compliance/postings.ts) : aucune affiche n'est déclarée obligatoire,
 *   aucun modèle officiel ni texte de loi n'est reproduit, un champ vide s'imprime « À compléter ».
 * - Préremplissage seulement à partir de données déjà saisies (établissement, IDCC, service de santé au travail, licence,
 *   et depuis v0.96 prix et allergènes de la carte calculés depuis les fiches techniques). Un champ égal à sa valeur
 *   préremplie n'est pas enregistré : il suit automatiquement les données d'ALTAIR (seule une saisie différente le fige).
 * - Photo justificative : JPEG, PNG ou WebP vérifiés sur les premiers octets, 5 Mo au plus.
 */
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { alcoholLicenceLabel } from "@/lib/compliance/rules";
import { OFFICIAL_MODEL_NOTE, POSTINGS, menuAllergensText, menuPricesText, postingByCode, postingState, renderPostingBody, type Paper, type PostingModel, type Prefill } from "@/lib/compliance/postings";
import { allergenLabel } from "@/lib/recipes/allergens";
import { Money, formatEUR } from "@/lib/finance";
import { soldMenuUnchecked } from "./stock";
import { renderPosters, type PosterInput } from "@/lib/compliance/posting-pdf";
import { sniffMime } from "./employee-space";
import { ComplianceError } from "./compliance";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

const P = schema.postingRecords;
export const MAX_POSTING_PHOTO = 5 * 1024 * 1024;

function modelOrThrow(code: string): PostingModel {
  const m = postingByCode(code);
  if (!m) throw new ComplianceError("Affiche inconnue du catalogue.");
  return m;
}

/** Valeurs de préremplissage tirées des données déjà saisies (jamais inventées). */
async function prefillValues(ctx: AccessContext, establishmentId: string, dbx: DB): Promise<Record<Prefill, string | null>> {
  const E = schema.establishments, C = schema.companies, R = schema.establishmentRegulatoryProfiles;
  const [row] = await dbx.select({ name: E.name, address: E.addressLine, postal: E.postalCode, city: E.city, idcc: E.idcc, hr: C.hrSettings })
    .from(E).innerJoin(C, eq(C.id, E.companyId)).where(and(eq(E.id, establishmentId), eq(E.organizationId, ctx.organizationId)));
  const [profile] = await dbx.select({ licence: R.alcoholLicence }).from(R).where(and(eq(R.establishmentId, establishmentId), eq(R.organizationId, ctx.organizationId)));
  const licence = profile?.licence && profile.licence !== "inconnue" ? alcoholLicenceLabel(profile.licence) : null;
  const menu = await soldMenuUnchecked(ctx, dbx);
  return {
    menu_prices: menuPricesText(menu, (p) => formatEUR(Money.of(p))),
    menu_allergens: menuAllergensText(menu, allergenLabel),
    establishment_name: row?.name ?? null,
    establishment_address: [row?.address, [row?.postal, row?.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null,
    idcc: row?.idcc ?? null,
    occupational_health: row?.hr?.occupationalHealth?.trim() || null,
    licence,
  };
}

const merged = (m: PostingModel, saved: Record<string, string> | null, pre: Record<Prefill, string | null>) =>
  Object.fromEntries(m.fields.map((f) => [f.key, saved?.[f.key]?.trim() ? saved[f.key]! : f.prefill ? pre[f.prefill] ?? "" : ""]));

/** Catalogue avec l'état de chaque affiche pour l'établissement (sans la photo). */
export async function listPostings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx.select({ id: P.id, code: P.code, values: P.values, location: P.location, installedOn: P.installedOn, photoMime: P.photoMime, validatedAt: P.validatedAt,
    validatedByName: P.validatedByName, updatedAt: P.updatedAt })
    .from(P).where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, est.id)));
  const pre = await prefillValues(ctx, est.id, dbx);
  return {
    establishment: { id: est.id, name: est.name },
    postings: POSTINGS.map((m) => {
      const r = rows.find((x) => x.code === m.code) ?? null;
      const values = merged(m, r?.values ?? null, pre);
      return { model: m, record: r, values, hasPhoto: !!r?.photoMime,
        state: postingState(m, r ? { values, hasPhoto: !!r.photoMime, validatedAt: r.validatedAt } : null) };
    }),
  };
}

export type PostingInput = { establishmentId: string; code: string; values: Record<string, string>; location?: string | null; installedOn?: string | null };

/** Enregistre les champs et l'emplacement. Toute modification retire la validation (le responsable revalide). */
export async function savePosting(ctx: AccessContext, input: PostingInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const m = modelOrThrow(input.code);
  const est = await requireEstablishment(ctx, input.establishmentId, dbx);
  const pre = await prefillValues(ctx, est.id, dbx);
  const values: Record<string, string> = {};
  const norm = (t: string) => t.replace(/\r\n?/g, "\n").trim();
  for (const f of m.fields) {
    const v = norm(String(input.values?.[f.key] ?? ""));
    if (v.length > 4000) throw new ComplianceError(`${f.label} : 4000 caractères au maximum.`);
    // Identique à la valeur tirée d'ALTAIR : non enregistré, le champ reste automatique.
    if (v && !(f.prefill && pre[f.prefill] && norm(pre[f.prefill]!) === v)) values[f.key] = v;
  }
  const location = input.location?.trim() ? input.location.trim().slice(0, 200) : null;
  const installedOn = input.installedOn?.trim() || null;
  if (installedOn && !/^\d{4}-\d{2}-\d{2}$/.test(installedOn)) throw new ComplianceError("Date d'installation invalide.");
  return dbx.transaction(async (tx) => {
    const [before] = await tx.select({ values: P.values, location: P.location, installedOn: P.installedOn, validatedAt: P.validatedAt }).from(P)
      .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, est.id), eq(P.code, m.code)));
    const set = { values, location, installedOn, validatedAt: null, validatedBy: null, validatedByName: null, updatedBy: ctx.userId, updatedAt: new Date() };
    const [row] = await tx.insert(P).values({ organizationId: ctx.organizationId, establishmentId: est.id, code: m.code, ...set })
      .onConflictDoUpdate({ target: [P.establishmentId, P.code], set, setWhere: eq(P.organizationId, ctx.organizationId) }).returning({ id: P.id });
    if (!row) throw new PermissionDeniedError("establishment");
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "posting.save", entityType: "posting_record", entityId: row.id,
      before: before ? { code: m.code, values: before.values, location: before.location, installedOn: before.installedOn, validated: !!before.validatedAt } : null,
      after: { code: m.code, values, location, installedOn } });
    return row.id;
  });
}

async function loadRecord(ctx: AccessContext, establishmentId: string, code: string, dbx: DB) {
  const m = modelOrThrow(code);
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx.select({ id: P.id, values: P.values, photoMime: P.photoMime, validatedAt: P.validatedAt }).from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, est.id), eq(P.code, m.code)));
  if (!r) throw new ComplianceError("Préparez d'abord l'affiche (champs et emplacement).");
  return { m, est, r };
}

/** Photo justificative de l'installation (remplace la précédente). Retire la validation. */
export async function setPostingPhoto(ctx: AccessContext, establishmentId: string, code: string, bytes: Uint8Array, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const { m, r } = await loadRecord(ctx, establishmentId, code, dbx);
  if (!bytes.length) throw new ComplianceError("Photo vide.");
  if (bytes.length > MAX_POSTING_PHOTO) throw new ComplianceError("Photo trop lourde : 5 Mo au maximum.");
  const mime = sniffMime(bytes);
  if (!mime || mime === "application/pdf") throw new ComplianceError("Photo au format JPEG, PNG ou WebP seulement.");
  await dbx.transaction(async (tx) => {
    await tx.update(P).set({ photo: Buffer.from(bytes), photoMime: mime, photoSize: bytes.length, validatedAt: null, validatedBy: null, validatedByName: null, updatedBy: ctx.userId, updatedAt: new Date() })
      .where(and(eq(P.id, r.id), eq(P.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "posting.photo", entityType: "posting_record", entityId: r.id, before: { hadPhoto: !!r.photoMime }, after: { code: m.code, mime, size: bytes.length } });
  });
}

export async function readPostingPhoto(ctx: AccessContext, establishmentId: string, code: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.view");
  const m = modelOrThrow(code);
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx.select({ photo: P.photo, mime: P.photoMime }).from(P).where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, est.id), eq(P.code, m.code)));
  return r?.photo && r.mime ? { bytes: new Uint8Array(r.photo), mime: r.mime } : null;
}

/** Validation par le responsable : exige une photo de l'installation. */
export async function validatePosting(ctx: AccessContext, establishmentId: string, code: string, authorName: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const { m, r } = await loadRecord(ctx, establishmentId, code, dbx);
  if (!r.photoMime) throw new ComplianceError("Ajoutez d'abord la photo de l'affiche installée.");
  const current = merged(m, r.values, await prefillValues(ctx, establishmentId, dbx));
  const missing = m.fields.filter((f) => !current[f.key]?.trim()).map((f) => f.label);
  if (missing.length) throw new ComplianceError(`Champs à compléter avant validation : ${missing.join(", ")}.`);
  await dbx.transaction(async (tx) => {
    await tx.update(P).set({ validatedAt: new Date(), validatedBy: ctx.userId, validatedByName: (authorName || "Responsable").slice(0, 120) }).where(and(eq(P.id, r.id), eq(P.organizationId, ctx.organizationId)));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "posting.validate", entityType: "posting_record", entityId: r.id, before: { validated: !!r.validatedAt }, after: { code: m.code, validated: true } });
  });
}

/** PDF d'une affiche, ou de toutes (« Télécharger tous mes affichages »), au format A4 ou A3. */
export async function postingsPdf(ctx: AccessContext, establishmentId: string, opts: { code?: string | null; paper: Paper; today: string; audience?: "salaries" | "clients" | null }, dbx: DB = defaultDb) {
  const l = await listPostings(ctx, establishmentId, dbx);
  const chosen = l.postings.filter((p) => (opts.code ? p.model.code === opts.code : true) && (opts.audience ? p.model.audience === opts.audience : true));
  if (opts.code && !chosen.length) throw new ComplianceError("Affiche inconnue du catalogue.");
  const posters: PosterInput[] = chosen.map((p) => ({
    title: p.model.title, lines: renderPostingBody(p.model, p.values), establishment: l.establishment.name,
    updatedOn: p.record ? p.record.updatedAt.toISOString().slice(0, 10) : opts.today, officialNote: p.model.officialModelWarning ? OFFICIAL_MODEL_NOTE : null,
  }));
  const bytes = await renderPosters(posters, opts.paper, `Affichages ${l.establishment.name}`);
  return { bytes, establishmentName: l.establishment.name, count: posters.length };
}
