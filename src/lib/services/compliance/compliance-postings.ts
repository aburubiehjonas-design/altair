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
import { mentionsRestaurant } from "@/lib/team/mentions-restaurant";
import { createHash } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { alcoholLicenceLabel } from "@/lib/compliance/rules";
import {
  OFFICIAL_MODEL_NOTE,
  POSTINGS,
  filledLines,
  collectiveHoursText,
  menuAllergensText,
  menuPricesText,
  missingFields,
  postingApplies,
  postingByCode,
  postingState,
  renderPostingBody,
  type Paper,
  type PostingModel,
  type Prefill,
} from "@/lib/compliance/postings";
import { findLabourInspection, findOccupationalHealth } from "@/lib/structure/labour-directory";
import { currentFirstAiders } from "@/lib/services/administratif/administratif-formations";
import { headcountByCompany } from "@/lib/services/finance/admin-calendar";
import { allergenLabel } from "@/lib/recipes/allergens";
import { Money, formatEUR } from "@/lib/finance";
import { soldMenuUnchecked } from "@/lib/services/purchasing/recipes-lecture";
import { renderPosters, type PosterInput } from "@/lib/compliance/posting-pdf";
import { myEmployee } from "@/lib/services/team/my-employee";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import { todayParis } from "@/lib/web/scope";
import { goneIn } from "@/lib/services/administratif/administratif-partis";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { parisDate } from "@/lib/team/clock";

const P = schema.postingRecords;

function modelOrThrow(code: string): PostingModel {
  const m = postingByCode(code);
  if (!m) throw new ComplianceError("Affiche inconnue du catalogue.");
  return m;
}

/** Intitulés des conventions collectives de la restauration (base KALI, relevés le 13/12/2026 via @socialgouv/kali-data 3.539.0). */
export const CONVENTION_TITLES: Record<string, string> = {
  "1979": "Convention collective nationale des hôtels, cafés, restaurants (HCR)",
  "1501": "Convention collective nationale de la restauration rapide (restauration livrée)",
  "1266": "Convention collective nationale du personnel des entreprises de restauration de collectivités",
};

/** Numéros nationaux d'urgence (service-public.gouv.fr, fiche F33954). */
export const EMERGENCY_NUMBERS =
  "SAMU : 15\nPolice secours : 17\nPompiers : 18\nNuméro d'urgence européen : 112\nPersonnes sourdes ou malentendantes : 114 (SMS, appli, visio)";

/** Propositions ALTAIR (modifiables), jamais présentées comme des données de l'établissement. */
const PROPOSALS = {
  consultation_place: "Auprès de la direction, sur simple demande, pendant le temps de présence.",
  duerp_access: "Auprès de la direction, sur simple demande, pendant le temps de travail.",
  cp_period: "Du 1er mai au 31 octobre",
  cp_order: "Fixé par la direction et communiqué à chaque salarié au moins un mois avant son départ.",
  smoking_rule: "Il est interdit de fumer et de vapoter dans les locaux de travail fermés et couverts.",
  fire_rules:
    "1. Donnez l'alerte : appelez le 18 ou le 112.\n2. Fermez les portes derrière vous, n'utilisez pas l'ascenseur.\n3. Évacuez calmement les clients et l'équipe par les sorties de secours.\n4. N'utilisez l'extincteur que sans prendre de risque.\n5. Rejoignez le point de rassemblement et attendez les secours.",
} as const;

/** Services trouvés dans l'annuaire public de l'administration. */
const officeContacts = (
  inspection: Awaited<ReturnType<typeof findLabourInspection>>,
  healthOffice: Awaited<ReturnType<typeof findOccupationalHealth>>,
) => ({
  inspection_service: inspection?.name ?? null,
  inspection_address: inspection?.address ?? null,
  inspection_phone: inspection?.phone ?? null,
  health_address: healthOffice?.address ?? null,
  health_phone: healthOffice?.phone ?? null,
});

/**
 * Valeurs de remplissage automatique (jamais inventées) : données déjà saisies (établissement, société, modèles de shift,
 * carte), annuaire public de l'administration (inspection du travail, santé au travail), numéros nationaux, propositions
 * ALTAIR. Les affiches destinées aux salariés n'utilisent pas la carte, celles des clients pas les annuaires.
 */
async function prefillValues(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB,
  withMenu = true,
  withStaff = true,
  today = parisDate(new Date()),
): Promise<Record<Prefill, string | null>> {
  const E = schema.establishments,
    C = schema.companies,
    R = schema.establishmentRegulatoryProfiles,
    T = schema.shiftTemplates;
  const [row] = await dbx
    .select({
      name: E.name,
      address: E.addressLine,
      postal: E.postalCode,
      city: E.city,
      idcc: E.idcc,
      hr: C.hrSettings,
    })
    .from(E)
    .innerJoin(C, eq(C.id, E.companyId))
    .where(and(eq(E.id, establishmentId), eq(E.organizationId, ctx.organizationId)));
  const [profile] = await dbx
    .select({ licence: R.alcoholLicence })
    .from(R)
    .where(and(eq(R.establishmentId, establishmentId), eq(R.organizationId, ctx.organizationId)));
  const licence = profile?.licence && profile.licence !== "inconnue" ? alcoholLicenceLabel(profile.licence) : null;
  // Les affiches destinées aux salariés n'utilisent pas la carte : pas de calcul inutile.
  const menu = withMenu ? await soldMenuUnchecked(ctx, dbx) : null;
  const health =
    (row && mentionsRestaurant(row.hr, { id: establishmentId, postalCode: row.postal }).occupationalHealth?.trim()) ||
    null;
  const [inspection, healthOffice, templates] = withStaff
    ? await Promise.all([
        findLabourInspection(row?.postal),
        findOccupationalHealth(health, row?.postal),
        dbx
          .select({
            name: T.name,
            startTime: T.startTime,
            endTime: T.endTime,
            breakMinutes: T.breakMinutes,
            resumeStart: T.resumeStart,
            resumeEnd: T.resumeEnd,
          })
          .from(T)
          .where(and(eq(T.organizationId, ctx.organizationId), eq(T.establishmentId, establishmentId)))
          .orderBy(asc(T.position), asc(T.startTime), asc(T.name)),
      ])
    : [null, null, []];
  // Lu dans le registre de sécurité (C06-201) : une formation finie ou un départ rend l'affiche du mur « À réimprimer ».
  const aiders = withStaff ? await currentFirstAiders(ctx.organizationId, establishmentId, today, dbx) : [];
  const rep = [row?.hr?.representativeName?.trim(), row?.hr?.representativeTitle?.trim()].filter(Boolean).join(", ");
  return {
    menu_prices: menu ? menuPricesText(menu, (p) => formatEUR(Money.of(p))) : null,
    menu_allergens: menu ? menuAllergensText(menu, allergenLabel) : null,
    establishment_name: row?.name ?? null,
    establishment_address:
      [row?.address, [row?.postal, row?.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null,
    idcc: row?.idcc ?? null,
    occupational_health: health,
    licence,
    ...officeContacts(inspection, healthOffice),
    emergency_numbers: EMERGENCY_NUMBERS,
    first_aiders: aiders.join(", ") || null,
    collective_hours: collectiveHoursText(templates),
    convention_title: row?.idcc ? (CONVENTION_TITLES[row.idcc] ?? null) : null,
    consultation_place: PROPOSALS.consultation_place,
    duerp_access: PROPOSALS.duerp_access,
    cp_period: PROPOSALS.cp_period,
    cp_order: PROPOSALS.cp_order,
    smoking_rule: PROPOSALS.smoking_rule,
    fire_rules: PROPOSALS.fire_rules,
    // Composé après coup depuis les affiches Inspection et Médecine du travail (voir withContacts).
    harassment_contacts: null,
    employer_signature: rep ? `Pour l'employeur : ${rep}` : null,
  };
}

/**
 * Contacts de l'affiche Harcèlement (art. D1151-1) : repris des affiches Médecine du travail et Inspection du travail telles
 * qu'elles sont (trouvées ou corrigées), plus le Défenseur des droits. Il faut l'adresse et le téléphone de chacun : sinon vide.
 */
export function harassmentContacts(health: Record<string, string>, inspection: Record<string, string>): string {
  const line = (label: string, v: Record<string, string>, extra?: string) =>
    v.service?.trim() && v.adresse?.trim() && v.telephone?.trim()
      ? `${label} : ${v.service.trim()}, ${v.adresse.trim().replace(/\n/g, ", ")}, tél. ${v.telephone.trim()}${extra ?? ""}`
      : null;
  const h = line("Médecine du travail", health);
  const i = line("Inspection du travail", inspection, inspection.agent?.trim() ? ` (${inspection.agent.trim()})` : "");
  if (!h || !i) return "";
  return [h, i, "Défenseur des droits : 09 69 39 00 00, Libre réponse 71120, 75342 Paris Cedex 07"].join("\n");
}

function withContacts(all: Map<string, Record<string, string>>, saved: Map<string, Record<string, string> | null>) {
  const v = all.get("harcelement");
  if (v && !saved.get("harcelement")?.contacts?.trim())
    v.contacts = harassmentContacts(all.get("medecine_travail") ?? {}, all.get("inspection_travail") ?? {});
}

const merged = (m: PostingModel, saved: Record<string, string> | null, pre: Record<Prefill, string | null>) =>
  Object.fromEntries(
    m.fields.map((f) => [f.key, saved?.[f.key]?.trim() ? saved[f.key]! : f.prefill ? (pre[f.prefill] ?? "") : ""]),
  );

/**
 * Consignes d'incendie et personnes chargées de les appliquer, telles qu'écrites sur l'affiche : le registre de sécurité les
 * reprend au lieu de les redemander (C06-282). `proposed` : consignes types d'ALTAIR, jamais relues par le restaurant.
 */
export async function fireInstructions(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  today = todayParis(),
) {
  assertPermission(ctx, "compliance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [row] = await dbx
    .select({ values: P.values })
    .from(P)
    .where(
      and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, establishmentId), eq(P.code, "incendie")),
    );
  const of = (k: string) => row?.values[k]?.trim() || null;
  const lines = [
    { key: "rassemblement", label: "Point de rassemblement", value: of("rassemblement") },
    { key: "evacuation", label: "Dirige l'évacuation", value: of("evacuation") },
    { key: "extincteurs", label: "Utilise les extincteurs", value: of("extincteurs") },
    { key: "alerte", label: "Appelle les pompiers", value: of("alerte") },
    { key: "handicap", label: "Aide aux personnes handicapées", value: of("handicap") },
  ];
  // Une affiche citait encore la personne partie pour diriger l'évacuation, sans un mot (C06-399).
  const gone = await goneIn(
    ctx.organizationId,
    establishmentId,
    lines.map((l) => (l.key === "rassemblement" ? null : l.value)),
    today,
    dbx,
  );
  return {
    rules: of("consignes") ?? PROPOSALS.fire_rules,
    proposed: !of("consignes"),
    lines: lines.map((l) => ({ ...l, gone: (l.key !== "rassemblement" && l.value && gone.get(l.value)) || null })),
  };
}

/**
 * v0.394 (RH › Affichage obligatoire) : `rh` = affiches destinées aux salariés seulement, avec les droits RH (team.view pour
 * lire, team.manage pour écrire), le module Conformité étant masqué. Sans `rh`, droits du module Conformité.
 */
export type PostingScope = { rh?: boolean };
const canView = (ctx: AccessContext, s: PostingScope) => assertPermission(ctx, s.rh ? "team.view" : "compliance.view");
const canManage = (ctx: AccessContext, s: PostingScope) =>
  assertPermission(ctx, s.rh ? "team.manage" : "compliance.manage");
const inScope = (m: PostingModel, s: PostingScope) => !s.rh || m.audience === "salaries";

/** Empreinte du texte d'une affiche : ce qui est au mur, comparé à ce qu'ALTAIR imprimerait aujourd'hui (C05-067). */
const digestOf = (m: PostingModel, values: Record<string, string>) =>
  createHash("sha256").update(renderPostingBody(m, values).join("\n")).digest("hex");

/** Catalogue avec l'état de chaque affiche pour l'établissement (sans la photo). */
export async function listPostings(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  scope: PostingScope = {},
  today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }),
) {
  canView(ctx, scope);
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({
      id: P.id,
      code: P.code,
      values: P.values,
      location: P.location,
      installedOn: P.installedOn,
      postedDigest: P.postedDigest,
      photoMime: P.photoMime,
      validatedAt: P.validatedAt,
      validatedByName: P.validatedByName,
      updatedAt: P.updatedAt,
    })
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, est.id)));
  const [pre, counts] = await Promise.all([
    prefillValues(ctx, est.id, dbx, !scope.rh, true, today),
    headcountByCompany(ctx, today, dbx),
  ]);
  // Effectif ALTAIR : décide seulement si le CSE ou le règlement intérieur sont concernés, sans les apprentis (C02-254).
  const { employed, counted: headcount } = counts.get(est.companyId) ?? { employed: 0, counted: 0 };
  const models = POSTINGS.filter((m) => inScope(m, scope));
  const saved = new Map(models.map((m) => [m.code, rows.find((x) => x.code === m.code)?.values ?? null]));
  const values = new Map(models.map((m) => [m.code, merged(m, saved.get(m.code) ?? null, pre)]));
  withContacts(values, saved);
  return {
    establishment: { id: est.id, name: est.name },
    employed,
    postings: models.map((m) => {
      const r = rows.find((x) => x.code === m.code) ?? null;
      const v = values.get(m.code)!;
      const applies = postingApplies(m, headcount);
      const missing = missingFields(m, v).map((f) => f.key);
      const digest = digestOf(m, v);
      // Un prix, une adresse ou un horaire a changé depuis la pose : l'affiche du mur est périmée. Une affiche incomplète
      // (annuaire public injoignable, par exemple) reste « À compléter », et une pose d'avant cette règle n'est pas mise en doute.
      const outdated = !!r?.installedOn && !!r.postedDigest && !missing.length && r.postedDigest !== digest;
      return {
        model: m,
        record: r,
        values: v,
        digest,
        outdated,
        onWall: !!r?.installedOn && !outdated,
        hasPhoto: !!r?.photoMime,
        applies,
        missing,
        state: applies
          ? postingState(m, { values: v, hasPhoto: !!r?.photoMime, validatedAt: r?.validatedAt ?? null, saved: !!r })
          : ("non_concernee" as const),
      };
    }),
  };
}

export type PostingInput = {
  establishmentId: string;
  code: string;
  values: Record<string, string>;
  location?: string | null;
};

/** Fiche déjà enregistrée d'une affiche, pour prévenir si une autre personne l'a complétée entre-temps. */
export async function postingRecordId(
  ctx: AccessContext,
  establishmentId: string,
  code: string,
  dbx: DB = defaultDb,
): Promise<string | null> {
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const [row] = await dbx
    .select({ id: P.id })
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, est.id), eq(P.code, code)));
  return row?.id ?? null;
}

/**
 * Enregistre les champs et l'emplacement. Changer un texte retire la validation ; l'affiche notée au mur garde sa date et
 * l'empreinte de ce qui y est : elle passe « À réimprimer », comme pour un changement automatique (C05-102). Noter seulement
 * l'emplacement, ou enregistrer sans rien changer, garde tout (C05-068).
 */
export async function savePosting(
  ctx: AccessContext,
  input: PostingInput,
  dbx: DB = defaultDb,
  scope: PostingScope = {},
) {
  canManage(ctx, scope);
  const m = modelOrThrow(input.code);
  if (!inScope(m, scope)) throw new ComplianceError("Affiche inconnue du catalogue.");
  const est = await requireEstablishment(ctx, input.establishmentId, dbx);
  return savePostingWith(ctx, est.id, input, await prefillValues(ctx, est.id, dbx, !scope.rh), dbx);
}

/** Écriture seule : les valeurs automatiques, qui interrogent l'annuaire public, sont lues avant toute transaction (C12-122). */
async function savePostingWith(
  ctx: AccessContext,
  establishmentId: string,
  input: Omit<PostingInput, "establishmentId">,
  pre: Record<Prefill, string | null>,
  dbx: DB,
) {
  const m = modelOrThrow(input.code);
  const values: Record<string, string> = {};
  const norm = (t: string) => t.replace(/\r\n?/g, "\n").trim();
  for (const f of m.fields) {
    const v = norm(String(input.values?.[f.key] ?? ""));
    if (v.length > 4000) throw new ComplianceError(`${f.label} : 4000 caractères au maximum.`);
    // Identique à la valeur tirée d'ALTAIR : non enregistré, le champ reste automatique.
    if (v && !(f.prefill && pre[f.prefill] && norm(pre[f.prefill]!) === v)) values[f.key] = v;
  }
  const location = input.location?.trim() ? input.location.trim().slice(0, 200) : null;
  return dbx.transaction(async (tx) => {
    const [before] = await tx
      .select({
        values: P.values,
        location: P.location,
        installedOn: P.installedOn,
        postedDigest: P.postedDigest,
        validatedAt: P.validatedAt,
      })
      .from(P)
      .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, establishmentId), eq(P.code, m.code)))
      .for("update");
    const sameText = !!before && m.fields.every((f) => (before.values[f.key]?.trim() ?? "") === (values[f.key] ?? ""));
    // Une pose sans empreinte (ancienne) ne dit pas ce qui est au mur, et une affiche incomplète n'est plus comparable :
    // la date est alors retirée.
    const filled = !missingFields(m, merged(m, values, pre)).length;
    const keepsPosting = sameText || (!!before?.postedDigest && filled);
    const set = {
      values,
      location,
      updatedBy: ctx.userId,
      ...(sameText
        ? {}
        : {
            ...(keepsPosting ? {} : { installedOn: null, postedDigest: null }),
            validatedAt: null,
            validatedBy: null,
            validatedByName: null,
            updatedAt: new Date(),
          }),
    };
    const [row] = await tx
      .insert(P)
      .values({ organizationId: ctx.organizationId, establishmentId, code: m.code, ...set })
      .onConflictDoUpdate({
        target: [P.establishmentId, P.code],
        set,
        setWhere: eq(P.organizationId, ctx.organizationId),
      })
      .returning({ id: P.id });
    if (!row) throw new PermissionDeniedError("establishment");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "posting.save",
      entityType: "posting_record",
      entityId: row.id,
      before: before
        ? {
            code: m.code,
            values: before.values,
            location: before.location,
            installedOn: before.installedOn,
            validated: !!before.validatedAt,
          }
        : null,
      after: { code: m.code, values, location, installedOn: keepsPosting ? (before?.installedOn ?? null) : null },
    });
    return row.id;
  });
}

/**
 * « À compléter » en un seul envoi (v0.409) : chaque valeur saisie s'ajoute aux champs déjà enregistrés de son affiche
 * (rien d'autre n'est effacé). Valeurs vides ignorées. Une écriture auditée par affiche modifiée.
 */
export async function fillPostingFields(
  ctx: AccessContext,
  establishmentId: string,
  entries: readonly { code: string; key: string; value: string }[],
  dbx: DB = defaultDb,
  scope: PostingScope = {},
) {
  canManage(ctx, scope);
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const byCode = new Map<string, Record<string, string>>();
  for (const e of entries) {
    const v = String(e.value ?? "").trim();
    const m = postingByCode(e.code);
    if (!v || !m || !inScope(m, scope) || !m.fields.some((f) => f.key === e.key)) continue;
    byCode.set(e.code, { ...(byCode.get(e.code) ?? {}), [e.key]: v });
  }
  if (!byCode.size) throw new ComplianceError("Rien à enregistrer : remplissez au moins un champ.");
  const pre = await prefillValues(ctx, est.id, dbx, !scope.rh);
  return dbx.transaction(async (tx) => {
    // Un envoi à la fois par établissement (C12-053) : deux personnes qui complètent la même affiche ne s'effacent pas.
    await tx
      .select({ id: schema.establishments.id })
      .from(schema.establishments)
      .where(and(eq(schema.establishments.id, est.id), eq(schema.establishments.organizationId, ctx.organizationId)))
      .for("no key update");
    const rows = await tx
      .select({ code: P.code, values: P.values, location: P.location })
      .from(P)
      .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, est.id)))
      .for("update");
    let saved = 0;
    const kept: string[] = [];
    for (const [code, asked] of byCode) {
      const r = rows.find((x) => x.code === code);
      const model = postingByCode(code)!;
      // Ces cases étaient vides à l'ouverture : une valeur déjà là vient d'un collègue. Elle était écrasée sans un mot (C05-115).
      const taken = (key: string) => !!r?.values?.[key]?.trim() && r.values[key]!.trim() !== asked[key];
      const added = Object.fromEntries(Object.entries(asked).filter(([key]) => !taken(key)));
      for (const x of model.fields) if (asked[x.key] && taken(x.key)) kept.push(`${model.title} · ${x.label}`);
      if (!Object.keys(added).length) continue;
      saved++;
      await savePostingWith(
        ctx,
        est.id,
        { code, values: { ...(r?.values ?? {}), ...added }, location: r?.location ?? null },
        pre,
        tx as unknown as DB,
      );
    }
    return { saved, kept };
  });
}

/**
 * REG-008 (audit 13/12/2026) : « C'est au mur ». L'affiche papier reste obligatoire pour certaines mentions : on note la
 * date d'affichage des affiches prêtes (une ou toutes). Un texte modifié ensuite passe l'affiche « À réimprimer ».
 * « Toutes » : seulement celles qui ne sont pas déjà au mur (leur date reste la vraie, C05-069), sans celles que l'activité
 * écarte (`skip` : pas d'alcool, pas de caméras).
 */
export async function markPostingsPosted(
  ctx: AccessContext,
  establishmentId: string,
  code: string | null,
  today: string,
  dbx: DB = defaultDb,
  scope: PostingScope = {},
  skip: (code: string) => boolean = () => false,
) {
  canManage(ctx, scope);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today))
    throw new ComplianceError("Date incomplète : choisissez le jour, le mois et l'année.");
  const l = await listPostings(ctx, establishmentId, dbx, scope, today);
  const ready = l.postings.filter((p) => p.applies && !p.missing.length);
  const targets = ready.filter((p) => (code ? p.model.code === code : !p.onWall && !skip(p.model.code)));
  if (!targets.length)
    throw new ComplianceError(
      code
        ? "Complétez d'abord cette affiche."
        : ready.length
          ? "Les affiches prêtes sont déjà notées au mur."
          : "Aucune affiche prête à afficher.",
    );
  await dbx.transaction(async (tx) => {
    for (const p of targets) {
      const [row] = await tx
        .insert(P)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: l.establishment.id,
          code: p.model.code,
          values: p.record?.values ?? {},
          installedOn: today,
          postedDigest: p.digest,
          updatedBy: ctx.userId,
        })
        .onConflictDoUpdate({
          target: [P.establishmentId, P.code],
          set: { installedOn: today, postedDigest: p.digest, updatedBy: ctx.userId },
          setWhere: eq(P.organizationId, ctx.organizationId),
        })
        .returning({ id: P.id });
      if (!row) throw new PermissionDeniedError("establishment");
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "posting.posted",
        entityType: "posting_record",
        entityId: row.id,
        before: { installedOn: p.record?.installedOn ?? null },
        after: { code: p.model.code, installedOn: today },
      });
    }
  });
  return targets.length;
}

/** PDF d'une affiche, ou de toutes (« Télécharger tous mes affichages »), au format A4 ou A3. */
export async function postingsPdf(
  ctx: AccessContext,
  establishmentId: string,
  opts: {
    code?: string | null;
    paper: Paper;
    today: string;
    audience?: "salaries" | "clients" | null;
    skip?: (code: string) => boolean;
  },
  dbx: DB = defaultDb,
  scope: PostingScope = {},
) {
  const l = await listPostings(ctx, establishmentId, dbx, scope, opts.today);
  // « Tout imprimer » laisse de côté les affiches non concernées (CSE sous 11 salariés…) ; une affiche demandée seule s'imprime toujours.
  const chosen = l.postings.filter(
    (p) =>
      (opts.code ? p.model.code === opts.code : p.applies && !opts.skip?.(p.model.code)) &&
      (opts.audience ? p.model.audience === opts.audience : true),
  );
  if (opts.code && !chosen.length) throw new ComplianceError("Affiche inconnue du catalogue.");
  const posters: PosterInput[] = chosen.map((p) => ({
    title: p.model.title,
    lines: renderPostingBody(p.model, p.values),
    establishment: l.establishment.name,
    // Changée depuis la pose (prix, adresse) : la date imprimée est celle du nouveau texte, pas de l'ancienne saisie.
    updatedOn: p.record && !p.outdated ? parisDate(p.record.updatedAt) : opts.today,
    officialNote: p.model.officialModelWarning ? OFFICIAL_MODEL_NOTE : null,
    refs: p.model.legal?.refs.map((r) => r.label).filter((x) => !x.startsWith("service-public")) ?? [],
    qr: p.model.qr ?? [],
    signature: !!p.model.signature,
  }));
  const bytes = await renderPosters(posters, opts.paper, `Affichages ${l.establishment.name}`);
  return { bytes, establishmentName: l.establishment.name, count: posters.length };
}

/**
 * Affichage numérique pour les salariés (v0.394) : dans « Mon espace », le salarié lit les affiches de son restaurant
 * destinées aux salariés, telles que préparées par la direction (champs vides : non montrés). Lecture seule (self.view),
 * limitée à l'établissement de sa fiche. Ne remplace pas l'affichage physique quand il est exigé (à valider).
 */
export async function myEstablishmentPostings(ctx: AccessContext, dbx: DB = defaultDb) {
  const me = await myEmployee(ctx, dbx);
  if (!me) return [];
  const rows = await dbx
    .select({ code: P.code, values: P.values, updatedAt: P.updatedAt })
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, me.establishmentId)));
  const pre = await prefillValues(ctx, me.establishmentId, dbx, false);
  // v0.409 : les affiches remplies toutes seules sont visibles sans avoir été enregistrées ; CSE et règlement intérieur
  // seulement si la direction les a remplis (l'effectif n'est pas lu avec les droits du salarié).
  const models = POSTINGS.filter(
    (m) => m.audience === "salaries" && (m.legal?.level !== "effectif" || rows.some((r) => r.code === m.code)),
  );
  const saved = new Map(models.map((m) => [m.code, rows.find((x) => x.code === m.code)?.values ?? null]));
  const values = new Map(models.map((m) => [m.code, merged(m, saved.get(m.code) ?? null, pre)]));
  withContacts(values, saved);
  return models.flatMap((m) => {
    const v = values.get(m.code)!;
    // Rien à montrer : aucun champ rempli et aucune ligne fixe (texte de loi, recours…).
    if (!m.fields.some((f) => v[f.key]?.trim()) && m.body.every((l) => /\{\w+\}/.test(l))) return [];
    const r = rows.find((x) => x.code === m.code);
    return [
      {
        code: m.code,
        title: m.title,
        // « À compléter (IDCC À compléter) » s'adressait au responsable : le salarié ne lit que ce qui est rempli (tour 251).
        lines: filledLines(renderPostingBody(m, v)),
        updatedAt: r?.updatedAt ?? null,
        links: m.qr ?? [],
      },
    ];
  });
}
