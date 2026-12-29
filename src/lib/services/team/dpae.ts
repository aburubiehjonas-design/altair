/**
 * DPAE en un clic (v0.137) : la déclaration est préparée depuis la fiche salarié et le contrat initial, sans ressaisie,
 * puis rangée dans le dossier du salarié ; l'accusé de réception déposé est classé dans le dossier et la DPAE passe
 * à « enregistrée ». L'envoi réel à l'URSSAF passe par le connecteur « API DPAE » (src/lib/integrations/dpae.ts), verrouillé
 * tant que le porteur ne l'a pas ouvert (audit 60 métiers A-36).
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement, audit pour toute écriture.
 */
import { logged } from "@/lib/fallback";
import { nomFichier } from "@/lib/format/sans-accent";
import { isCalendarDay } from "@/lib/format/date-heure";
import { and, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { open as openSecret } from "@/lib/auth/secret-box";
import { renderPdf } from "@/lib/documents/pdf";
import {
  DPAE_NOT_APPLICABLE,
  dpaeBlocking,
  dpaeDoc,
  dpaeMissing,
  type DpaeContract,
  type DpaePerson,
} from "@/lib/team/dpae";
import {
  DPAE_ERROR_LABEL,
  DpaeApiError,
  authenticate,
  deposit,
  downloadReturn,
  listReturns,
  parseDpaeAr,
  type DpaeTransportStatus,
} from "@/lib/integrations/dpae";
import { buildDpaeXml, dpaeXmlCheck, latin1Bytes, type DpaeXmlInput } from "@/lib/team/dpae-xml";
import { dpaeContractNature, trialDays, bornInFrance } from "@/lib/team/dpae";
import { loadEmployer } from "@/lib/services/team/hr-documents";
import { MANDAT_A_REDONNER, dpaeLinkFor, mandatPerime, type DpaeVia } from "@/lib/services/team/dpae-login";
import { recordDpae } from "@/lib/services/team/team-contrats";
import { uploadEmployeeFileDetailed } from "@/lib/services/team/employee-fichiers";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, membersWith, mustReach } from "@/lib/services/core/notification-commun";
import { requireEstablishment } from "@/lib/services/core/scope";
import { wholeContract } from "@/lib/team/hr";
import { DomainError } from "@/lib/errors";
import { siLibre } from "@/lib/db/verrou";

export class DpaeError extends DomainError {}
const todayParis = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const day = (iso: string) => iso.split("-").reverse().join("/");
const frDateIso = day;

async function loadContract(ctx: AccessContext, contractId: string, dbx: DB) {
  if (!isUuid(contractId)) throw new DpaeError("Contrat introuvable.", { code: "introuvable" });
  const [c] = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(
      and(eq(schema.employeeContracts.id, contractId), eq(schema.employeeContracts.organizationId, ctx.organizationId)),
    );
  if (!c) throw new DpaeError("Contrat introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, c.employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new DpaeError("Contrat introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  if (c.amendsId) throw new DpaeError("La DPAE se rattache au contrat initial, pas à un avenant.");
  return { c: { ...c, endDate: await declaredEnd(c, dbx) }, e };
}

/**
 * Terme à déclarer (C02-196) : un avenant clôt le contrat initial la veille de son effet. Une DPAE faite après lui annonçait
 * un CDD de quelques semaines ; le terme est celui du contrat entier.
 */
async function declaredEnd(c: typeof schema.employeeContracts.$inferSelect, dbx: DB) {
  if (c.endReason !== "avenant") return c.endDate;
  const C = schema.employeeContracts;
  const all = await dbx
    .select()
    .from(C)
    .where(and(eq(C.organizationId, c.organizationId), eq(C.employeeId, c.employeeId)));
  return wholeContract(all, c).endDate;
}

type Emp = typeof schema.employees.$inferSelect;
/** NIR : en clair seulement pour le document préparé ; ailleurs, on sait seulement s'il est renseigné. */
function personOf(e: Emp, nir: "clair" | "presence"): DpaePerson {
  let socialSecurity: string | null = null;
  if (e.socialSecurityEnc) {
    if (nir === "presence") socialSecurity = "renseigné";
    else
      try {
        socialSecurity = openSecret(e.socialSecurityEnc).replace(
          /^(\d)(\d{2})(\d{2})(\w{2})(\d{3})(\d{3})(\d{2})$/,
          "$1 $2 $3 $4 $5 $6 $7",
        );
      } catch {
        socialSecurity = null;
      }
  }
  return {
    gender: e.gender,
    firstName: e.firstName,
    lastName: e.lastName,
    birthName: e.birthName,
    birthDate: e.birthDate,
    birthPlace: e.birthPlace,
    birthCountry: e.birthCountry,
    birthDepartment: e.birthDepartment,
    nationality: e.nationality,
    address: [e.addressLine, [e.postalCode, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null,
    workPermitType: null,
    workPermitNumber: null,
    workPermitExpiry: null,
    socialSecurity,
  };
}

export interface DpaeOverview {
  contractId: string;
  notApplicable: string | null;
  missing: string[];
  blocking: string[];
  transport: DpaeTransportStatus;
  prepared: { id: string; title: string; createdAt: Date } | null;
  receipt: { id: string; title: string; createdAt: Date } | null;
  /** Ce qui manque au fichier officiel (heure d'embauche à part : elle se saisit à côté du bouton). */
  xmlMissing: string[];
  /** Dernier envoi par l'API (v0.338) : flux, accepté au dépôt, essai ou réel, résultat de l'accusé s'il est arrivé. */
  lastSend: {
    at: Date;
    fluxId: string | null;
    accepted: boolean;
    test: boolean;
    result: "en_attente" | "enregistree" | "rejetee";
    detail: string | null;
    /** Compte URSSAF utilisé : celui de la société, ou le concentrateur ALTAIR (son accusé se lit avec le même). */
    via: DpaeVia;
  } | null;
}

/** État de la DPAE d'un contrat initial : rubriques manquantes, document préparé, accusé rangé. Lecture seule. */
export async function dpaeOverview(ctx: AccessContext, contractId: string, dbx: DB = defaultDb): Promise<DpaeOverview> {
  assertPermission(ctx, "team.view");
  const { c, e } = await loadContract(ctx, contractId, dbx);
  const { employer, establishment } = await loadEmployer(ctx, e.establishmentId, dbx);
  const missing = dpaeMissing(employer, personOf(e, "presence"), c as DpaeContract);
  const F = schema.employeeFiles;
  const files = await dbx
    .select({ id: F.id, title: F.title, category: F.category, createdAt: F.createdAt })
    .from(F)
    .where(
      and(
        eq(F.organizationId, ctx.organizationId),
        eq(F.employeeId, e.id),
        inArray(F.category, ["dpae", "dpae_preparee"]),
      ),
    )
    .orderBy(desc(F.createdAt));
  // Salarié réembauché : l'accusé de l'ancienne embauche n'est pas celui de la nouvelle (C02-078). Le titre écrit par ALTAIR
  // porte la date d'embauche ; un fichier au titre libre va à l'embauche en cours de saisie quand il a été déposé.
  const C = schema.employeeContracts;
  const hires = await dbx
    .select({ id: C.id, startDate: C.startDate, createdAt: C.createdAt })
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.employeeId, e.id), isNull(C.amendsId)))
    .orderBy(desc(C.createdAt));
  const hireOf = (f: (typeof files)[number]) => {
    const written = hires.find((h) => f.title.endsWith(`embauche le ${day(h.startDate)}`));
    return (written ?? hires.find((h) => h.createdAt <= f.createdAt) ?? hires.at(-1))?.id;
  };
  const pick = (cat: string) => files.find((f) => f.category === cat && hireOf(f) === c.id) ?? null;
  const strip = (f: (typeof files)[number] | null) => (f ? { id: f.id, title: f.title, createdAt: f.createdAt } : null);
  // Le NIR n'est pas déchiffré pour un simple affichage : il est contrôlé au moment de l'envoi.
  const xmlMissing = dpaeXmlCheck(xmlInputOf(employer, establishment, e, c, null), todayParis())
    .filter((a) => a.field !== "hireTime")
    .map((a) => a.message);
  return {
    contractId: c.id,
    notApplicable: DPAE_NOT_APPLICABLE[c.kind] ?? null,
    missing,
    blocking: dpaeBlocking(missing),
    transport: (await dpaeLinkFor(ctx.organizationId, e.establishmentId, dbx)).transport,
    prepared: strip(pick("dpae_preparee")),
    receipt: strip(pick("dpae")),
    xmlMissing,
    lastSend: await lastSendOf(dbx, ctx.organizationId, c.id),
  };
}

/** Dernier envoi par l'API et son issue, d'après le journal (dpae.send puis dpae.ar). */
async function lastSendOf(dbx: DB, organizationId: string, contractId: string): Promise<DpaeOverview["lastSend"]> {
  const A = schema.auditLog;
  const rows = await dbx
    .select({ at: A.createdAt, action: A.action, after: A.after })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.entityType, "employee_contract"),
        eq(A.entityId, contractId),
        inArray(A.action, ["dpae.send", "dpae.ar"]),
      ),
    )
    .orderBy(desc(A.createdAt))
    .limit(10);
  const send = rows.find((r) => r.action === "dpae.send");
  if (!send) return null;
  const sa = (send.after ?? {}) as { fluxId?: string | null; accepted?: boolean; test?: boolean; via?: DpaeVia };
  const ar = rows.find(
    (r) => r.action === "dpae.ar" && r.at >= send.at && (r.after as { fluxId?: string })?.fluxId === sa.fluxId,
  );
  const aa = (ar?.after ?? null) as { registered?: boolean; conforme?: boolean; detail?: string | null } | null;
  return {
    at: send.at,
    fluxId: sa.fluxId ?? null,
    accepted: !!sa.accepted,
    test: !!sa.test,
    result: !sa.accepted ? "rejetee" : aa ? (aa.registered || aa.conforme ? "enregistree" : "rejetee") : "en_attente",
    detail: aa?.detail ?? null,
    via: sa.via === "concentrateur" ? "concentrateur" : "societe",
  };
}

/**
 * « Déclarer la DPAE » : complète l'heure d'embauche si elle est fournie, prépare la déclaration (PDF) depuis la fiche
 * et le contrat, et la range dans le dossier du salarié (catégorie « DPAE préparée », non visible du salarié).
 * Rien n'est transmis à l'URSSAF.
 */
export async function declareDpae(
  ctx: AccessContext,
  contractId: string,
  input: { hireTime?: string | null } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const loaded = await loadContract(ctx, contractId, dbx);
  const e = loaded.e;
  let c = loaded.c;
  if (DPAE_NOT_APPLICABLE[c.kind]) throw new DpaeError(DPAE_NOT_APPLICABLE[c.kind]);
  const hireTime = input.hireTime?.trim() || null;
  if (hireTime && hireTime !== c.hireTime) {
    if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(hireTime))
      throw new DpaeError("Heure d'embauche incomplète : écrivez-la comme 14:30.");
    const before = c.hireTime;
    [c] = (await dbx.transaction(async (tx) => {
      const rows = await tx
        .update(schema.employeeContracts)
        .set({ hireTime, updatedAt: new Date() })
        .where(
          and(eq(schema.employeeContracts.id, c.id), eq(schema.employeeContracts.organizationId, ctx.organizationId)),
        )
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "contract.hire_time",
        entityType: "employee_contract",
        entityId: c.id,
        before: { hireTime: before },
        after: { hireTime },
      });
      return rows;
    })) as [typeof c];
    c = { ...c, endDate: loaded.c.endDate };
  }
  const { employer } = await loadEmployer(ctx, e.establishmentId, dbx);
  const person = personOf(e, "clair");
  const blocking = dpaeBlocking(dpaeMissing(employer, person, c as DpaeContract));
  if (blocking.length) throw new DpaeError(`Informations manquantes : ${blocking.join(" ; ")}.`);
  const { transport } = await dpaeLinkFor(ctx.organizationId, e.establishmentId, dbx);
  const bytes = await renderPdf(dpaeDoc(employer, person, c as DpaeContract, new Date()), {
    title: `DPAE · ${e.firstName} ${e.lastName}`,
    author: employer.companyName,
    footer: `${employer.companyName} · DPAE préparée par ALTAIR · ${e.firstName} ${e.lastName}`,
  });
  const file = await uploadEmployeeFileDetailed(
    ctx,
    e.id,
    {
      category: "dpae_preparee",
      title: `DPAE prête à déposer · embauche le ${day(c.startDate)}`,
      fileName: `dpae-${nomFichier(`${e.firstName}-${e.lastName}`)}-${c.startDate}.pdf`,
      bytes,
      visibleToEmployee: false,
    },
    dbx,
  );
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "dpae.prepare",
    entityType: "employee_contract",
    entityId: c.id,
    after: { fileId: file.id, mode: transport.mode, sentToUrssaf: false },
  });
  return { fileId: file.id, transport };
}

/**
 * Range l'accusé de réception de la DPAE dans le dossier du salarié (catégorie « DPAE ») et enregistre la DPAE
 * sur le contrat initial (date de l'accusé, aujourd'hui par défaut ; n° facultatif).
 */
export async function attachDpaeReceipt(
  ctx: AccessContext,
  contractId: string,
  input: { fileName: string; bytes: Uint8Array; declaredOn?: string | null; reference?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const { c, e } = await loadContract(ctx, contractId, dbx);
  if (DPAE_NOT_APPLICABLE[c.kind]) throw new DpaeError(DPAE_NOT_APPLICABLE[c.kind]);
  const declaredOn = input.declaredOn?.trim() || todayParis();
  if (!isCalendarDay(declaredOn) || declaredOn > todayParis())
    throw new DpaeError("Date de l'accusé invalide (passée ou du jour).");
  const file = await uploadEmployeeFileDetailed(
    ctx,
    e.id,
    {
      category: "dpae",
      title: `Accusé de réception DPAE · embauche le ${day(c.startDate)}`,
      fileName: input.fileName,
      bytes: input.bytes,
      visibleToEmployee: true,
    },
    dbx,
  );
  await recordDpae(
    ctx,
    c.id,
    { status: "enregistree", declaredOn, reference: input.reference ?? c.dpaeReference, note: c.dpaeNote },
    dbx,
  );
  return { fileId: file.id, duplicate: file.duplicate };
}

type Est = Awaited<ReturnType<typeof loadEmployer>>["establishment"];
type Ctr = typeof schema.employeeContracts.$inferSelect;
/** Données structurées du fichier DPAE officiel, reprises de l'établissement, de la fiche et du contrat (rien d'inventé). */
function xmlInputOf(
  em: Awaited<ReturnType<typeof loadEmployer>>["employer"],
  est: Est,
  e: Emp,
  c: Ctr,
  nir: string | null,
): DpaeXmlInput {
  const nature = dpaeContractNature(c.kind).code;
  return {
    employer: {
      siret: est.siret,
      legalName: em.companyName,
      apeCode: est.apeCode,
      urssafCode: em.urssafCode ?? null,
      street: est.addressLine,
      postalCode: est.postalCode,
      city: est.city,
    },
    employee: {
      birthName: e.birthName || e.lastName,
      usualName: e.lastName,
      firstName: e.firstName,
      gender: e.gender,
      nir,
      birthDate: e.birthDate,
      birthPlace: e.birthPlace,
      birthDepartment: bornInFrance(e) ? e.birthDepartment : "99",
    },
    contract: {
      nature,
      startDate: c.startDate,
      hireTime: c.hireTime,
      endDate: nature === "CDD" ? c.endDate : null,
      healthServiceCode: em.occupationalHealthCode ?? null,
      trialDays: trialDays(c.startDate, c.trialEndDate),
    },
  };
}

/**
 * « Envoyer la DPAE » (v0.338, demande de Jonas du 11/12/2026) : un clic confirmé envoie la déclaration à l'URSSAF par l'API
 * (indicateur 120, ou 1 si DPAE_URSSAF_TEST=oui), range la DPAE envoyée dans le dossier du salarié, puis l'accusé de
 * réception dès que l'URSSAF le remet (tout de suite si possible, sinon par le planificateur) : la DPAE passe alors à
 * « enregistrée » sans aucune autre action.
 */
export async function sendDpae(
  ctx: AccessContext,
  contractId: string,
  input: { hireTime?: string | null } = {},
  dbx: DB = defaultDb,
  fetchFn?: typeof fetch,
) {
  assertPermission(ctx, "team.manage");
  const loaded = await loadContract(ctx, contractId, dbx);
  const e = loaded.e;
  let c = loaded.c;
  if (DPAE_NOT_APPLICABLE[c.kind]) throw new DpaeError(DPAE_NOT_APPLICABLE[c.kind]);
  if (c.dpaeStatus === "enregistree") throw new DpaeError("La DPAE de ce contrat est déjà enregistrée.");
  const { transport, creds, source } = await dpaeLinkFor(ctx.organizationId, e.establishmentId, dbx);
  if (transport.mode !== "api" || !creds) throw new DpaeError(transport.reason);
  const hireTime = input.hireTime?.trim() || null;
  if (hireTime && hireTime !== c.hireTime) {
    if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(hireTime))
      throw new DpaeError("Heure d'embauche incomplète : écrivez-la comme 14:30.");
    const before = c.hireTime;
    [c] = (await dbx.transaction(async (tx) => {
      const rows = await tx
        .update(schema.employeeContracts)
        .set({ hireTime, updatedAt: new Date() })
        .where(
          and(eq(schema.employeeContracts.id, c.id), eq(schema.employeeContracts.organizationId, ctx.organizationId)),
        )
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "contract.hire_time",
        entityType: "employee_contract",
        entityId: c.id,
        before: { hireTime: before },
        after: { hireTime },
      });
      return rows;
    })) as [typeof c];
    c = { ...c, endDate: loaded.c.endDate };
  }
  const { employer, establishment } = await loadEmployer(ctx, e.establishmentId, dbx);
  if (mandatPerime(creds.declarant?.siret, establishment.siret)) throw new DpaeError(MANDAT_A_REDONNER);
  let nir: string | null = null;
  if (e.socialSecurityEnc) {
    try {
      nir = openSecret(e.socialSecurityEnc);
    } catch {
      nir = null;
    }
  }
  const input2 = xmlInputOf(employer, establishment, e, c, nir);
  const anomalies = dpaeXmlCheck(input2, todayParis());
  if (anomalies.length) throw new DpaeError(`À compléter avant l'envoi : ${anomalies.map((a) => a.message).join(" ")}`);
  const file = latin1Bytes(buildDpaeXml(input2, { test: transport.test, today: todayParis() }));
  // Un seul envoi à la fois par contrat (audit du 17/12/2026, RH-12) : un double clic ou un second onglet reçoit un refus au
  // lieu d'envoyer une seconde DPAE. Le verrou vit hors du pool (C12-052) : l'URSSAF peut mettre 50 secondes à répondre, et la
  // connexion gardée pendant ce temps manquait aux pages des autres personnes.
  const envoi = await siLibre(`dpae:${c.id}`, async () => {
    const last = await lastSendOf(dbx, ctx.organizationId, c.id);
    if (last && !last.test && last.result === "en_attente")
      throw new DpaeError("Une DPAE est déjà partie pour ce contrat : son accusé de réception arrive dans le dossier.");
    let r;
    try {
      const token = await authenticate(creds, fetchFn);
      r = await deposit(token, file, fetchFn);
    } catch (err) {
      if (err instanceof DpaeApiError) throw new DpaeError(err.message);
      throw err;
    }
    await writeAudit(dbx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "dpae.send",
      entityType: "employee_contract",
      entityId: c.id,
      after: { test: transport.test, via: source, fluxId: r.fluxId, accepted: r.accepted, httpStatus: r.status },
    });
    return r;
  });
  if (!envoi.pris) throw new DpaeError("Une DPAE est en cours d'envoi pour ce contrat : patientez quelques secondes.");
  const result = envoi.valeur;
  if (!result.accepted) return { accepted: false, test: transport.test, fluxId: result.fluxId, registered: false };
  // La DPAE envoyée, rangée dans le dossier (non visible du salarié). Partie à l'URSSAF : une panne ici ne la dit pas refusée
  // (C12-355), le journal en garde le numéro et l'accusé arrive dans le dossier.
  await renderPdf(
    dpaeDoc(employer, personOf(e, "clair"), c as DpaeContract, new Date(), {
      fluxId: result.fluxId,
      test: transport.test,
    }),
    {
      title: `DPAE · ${e.firstName} ${e.lastName}`,
      author: employer.companyName,
      footer: `${employer.companyName} · DPAE envoyée par ALTAIR · ${e.firstName} ${e.lastName}`,
    },
  )
    .then((bytes) =>
      uploadEmployeeFileDetailed(
        ctx,
        e.id,
        {
          category: "dpae_preparee",
          title: `${transport.test ? "DPAE d'essai envoyée" : "DPAE envoyée à l'URSSAF"} · embauche le ${day(c.startDate)}`,
          fileName: `dpae-${nomFichier(`${e.firstName}-${e.lastName}`)}-${c.startDate}.pdf`,
          bytes,
          visibleToEmployee: false,
        },
        dbx,
      ),
    )
    .catch(logged("dpae-dossier", null));
  // L'accusé est parfois déjà prêt : on essaie tout de suite, sinon le planificateur le range plus tard.
  let issue: "enregistree" | "rejetee" | null = null;
  try {
    issue = await collectDpaeReceipt(ctx, c.id, dbx, fetchFn);
  } catch {
    issue = null;
  }
  const refused = issue === "rejetee";
  // Refus lu tout de suite : l'écran le dit à la personne, l'alerte du planificateur ne le répète pas.
  if (refused && result.fluxId)
    await writeAudit(dbx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: DPAE_TOLD,
      entityType: "employee_contract",
      entityId: c.id,
      after: { fluxId: result.fluxId, kind: "dpae_refusee" },
    });
  return {
    accepted: true,
    test: transport.test,
    fluxId: result.fluxId,
    registered: issue === "enregistree",
    refused,
  };
}

/** Trace « déjà dit » d'un refus ou d'un silence de l'URSSAF, un seul par envoi. */
const DPAE_TOLD = "dpae.alerte";
/** Un accusé arrive en quelques minutes : au bout d'un jour, il faut vérifier ailleurs. */
const DPAE_SILENCE_MS = 86_400_000;

/**
 * DPAE réelle refusée par l'URSSAF, ou sans réponse depuis un jour (C16-228) : l'écran avait dit « envoyée », et personne
 * n'apprenait que l'embauche n'était pas déclarée. Celui qui l'a envoyée, sinon les responsables, une fois par envoi.
 */
async function tellDpae(dbx: DB, s: { org: string; user: string; contractId: string }, now: Date): Promise<boolean> {
  const last = await lastSendOf(dbx, s.org, s.contractId);
  if (!last || last.test || !last.fluxId) return false;
  const late = last.result === "en_attente" && now.getTime() - last.at.getTime() >= DPAE_SILENCE_MS;
  if (last.result !== "rejetee" && !late) return false;
  const kind = late ? "dpae_sans_reponse" : "dpae_refusee";
  const K = schema.employeeContracts,
    E = schema.employees,
    A = schema.auditLog;
  return ifSomeoneTold(dbx, async (tx) => {
    // Déclarée autrement depuis (accusé déposé, référence saisie), ou salarié parti : plus rien à faire. Ligne tenue : deux
    // passages en même temps n'envoient qu'une alerte.
    const [c] = await tx
      .select({
        start: K.startDate,
        id: E.id,
        est: E.establishmentId,
        first: E.firstName,
        last: E.lastName,
        own: E.userId,
      })
      .from(K)
      .innerJoin(E, eq(E.id, K.employeeId))
      .where(and(eq(K.id, s.contractId), eq(K.organizationId, s.org), isNull(K.dpaeStatus), isNull(E.archivedAt)))
      .for("no key update", { of: K });
    if (!c) return false;
    const told = await tx
      .select({ after: A.after })
      .from(A)
      .where(and(eq(A.organizationId, s.org), eq(A.action, DPAE_TOLD), eq(A.entityId, s.contractId)));
    const same = (x: unknown) => (x as { fluxId?: string; kind?: string } | null) ?? {};
    if (told.some((t) => same(t.after).fluxId === last.fluxId && same(t.after).kind === kind)) return false;
    const managers = await membersWith(tx, s.org, "team.manage", c.est, c.own);
    const name = `${c.first} ${c.last}`.trim();
    const r = await dispatchNotification(tx, s.org, managers.includes(s.user) ? [s.user] : managers, {
      category: "echeances_rh",
      kind,
      establishmentId: c.est,
      title: late ? `DPAE sans réponse de l'URSSAF : ${name}` : `DPAE refusée par l'URSSAF : ${name}`,
      body: late
        ? `Embauche du ${day(c.start)} : l'accusé n'est pas arrivé un jour après l'envoi. Vérifiez sur net-entreprises.fr qu'elle est bien enregistrée.`
        : `L'embauche du ${day(c.start)} n'est pas déclarée. Le motif est sur son contrat : corrigez, puis renvoyez la DPAE.`,
      href: `/equipe/${c.id}?onglet=contrats`,
    });
    mustReach(r);
    await writeAudit(tx, {
      organizationId: s.org,
      userId: null,
      action: DPAE_TOLD,
      entityType: "employee_contract",
      entityId: s.contractId,
      after: { fluxId: last.fluxId, kind },
    });
    return true;
  });
}

/** Motif lisible d'une déclaration refusée. */
function refusalDetail(received: boolean, error: string | null) {
  if (!received) return "Bilan d'anomalies de l'URSSAF : déclaration non conforme.";
  const code = error && !/^0+$/.test(error) ? error.replace(/^0+(?=\d)/, "") : null;
  return code ? `Code ${code} : ${DPAE_ERROR_LABEL[code] ?? "voir l'accusé"}.` : null;
}

/**
 * Lit les retours du dernier envoi ; si l'accusé de réception de la DPAE (retour 41) est là, il est rangé dans le dossier
 * (PDF, visible du salarié) et, pour un envoi réel accepté, la DPAE passe à « enregistrée » avec la référence du dossier.
 * Un envoi d'essai n'enregistre jamais la DPAE. Renvoie l'issue, ou null si rien n'est encore arrivé.
 */
export async function collectDpaeReceipt(
  ctx: AccessContext,
  contractId: string,
  dbx: DB = defaultDb,
  fetchFn?: typeof fetch,
): Promise<"enregistree" | "rejetee" | null> {
  assertPermission(ctx, "team.manage");
  const { c, e } = await loadContract(ctx, contractId, dbx);
  const last = await lastSendOf(dbx, ctx.organizationId, c.id);
  if (!last?.fluxId || !last.accepted || last.result !== "en_attente") return null;
  const { creds } = await dpaeLinkFor(ctx.organizationId, e.establishmentId, dbx, process.env, last.via);
  if (!creds) return null;
  let returns, token;
  try {
    token = await authenticate(creds, fetchFn);
    returns = await listReturns(token, last.fluxId, fetchFn);
  } catch (err) {
    if (err instanceof DpaeApiError) throw new DpaeError(err.message);
    throw err;
  }
  const ban = returns.find((r) => r.nature === "11" && r.statut === "KO");
  const ar = returns.find((r) => r.nature === "41" && r.url);
  // Un essai ne reçoit jamais l'accusé 41 (guide API DPAE) : le certificat de conformité (11) en est le résultat.
  const conforme = last.test && !ban && returns.some((r) => r.nature === "11" && r.statut === "OK");
  if (!ar && !ban && !conforme) return null;
  let parsed = {
    registered: false,
    reference: null as string | null,
    error1: null as string | null,
    error2: null as string | null,
  };
  let text = "";
  if (ar?.url) {
    try {
      text = new TextDecoder("latin1").decode(await downloadReturn(token, ar.url, fetchFn));
    } catch (err) {
      if (err instanceof DpaeApiError) throw new DpaeError(err.message);
      throw err;
    }
    parsed = parseDpaeAr(text);
  }
  const detail = conforme ? null : refusalDetail(!!ar, parsed.error2);
  const registered = conforme || (!!ar && parsed.registered);
  if (ar) {
    const { employer } = await loadEmployer(ctx, e.establishmentId, dbx);
    const lines = text
      .split(/\r?\n/)
      .map((l) =>
        l
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter(Boolean)
      .slice(0, 120);
    const pdf = await renderPdf(
      [
        { kind: "title", text: "Accusé de réception de la DPAE" },
        { kind: "subtitle", text: `${e.firstName} ${e.lastName} · embauche le ${frDateIso(c.startDate)}` },
        {
          kind: "para",
          text: `Remis par l'URSSAF (API DPAE, flux n° ${last.fluxId})${parsed.reference ? `, référence du dossier ${parsed.reference}` : ""}. ${last.test ? "Envoi d'ESSAI : aucune embauche enregistrée." : registered ? "DPAE enregistrée." : `DPAE non enregistrée${detail ? ` (${detail})` : ""}.`}`,
          size: 9,
        },
        { kind: "heading", text: "Contenu de l'accusé" },
        { kind: "list", items: lines.length ? lines : ["(accusé vide)"] },
      ],
      {
        title: `Accusé DPAE · ${e.firstName} ${e.lastName}`,
        author: employer.companyName,
        footer: `${employer.companyName} · accusé de réception DPAE (URSSAF)`,
      },
    );
    await uploadEmployeeFileDetailed(
      ctx,
      e.id,
      {
        category: last.test ? "dpae_preparee" : "dpae",
        title: `${last.test ? "Accusé d'essai DPAE" : "Accusé de réception DPAE"} · embauche le ${day(c.startDate)}`,
        fileName: `accuse-dpae-${c.startDate}.pdf`,
        bytes: pdf,
        visibleToEmployee: !last.test && registered,
      },
      dbx,
    );
  }
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "dpae.ar",
    entityType: "employee_contract",
    entityId: c.id,
    after: {
      fluxId: last.fluxId,
      registered: registered && !last.test,
      conforme: registered && last.test,
      test: last.test,
      reference: parsed.reference,
      error1: parsed.error1,
      error2: parsed.error2,
      detail,
    },
  });
  if (registered && !last.test) {
    await recordDpae(
      ctx,
      c.id,
      {
        status: "enregistree",
        declaredOn: last.at.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }),
        reference: parsed.reference,
        note: null,
      },
      dbx,
    );
    return "enregistree";
  }
  return last.test && registered ? "enregistree" : "rejetee";
}

/**
 * Planificateur (v0.338) : accusés de réception des DPAE envoyées ces 30 derniers jours et pas encore rangés.
 * Au plus une lecture toutes les 10 minutes. Agit au nom de la personne qui a envoyé la DPAE (droits du propriétaire,
 * limités à son organisation), comme les autres traitements automatiques.
 */
export async function runDpaeReceipts(
  now: Date,
  dbx: DB = defaultDb,
  fetchFn?: typeof fetch,
): Promise<{ checked: number; filed: number }> {
  if (now.getUTCMinutes() % 10 !== 0) return { checked: 0, filed: 0 };
  const A = schema.auditLog;
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const sends = await dbx
    .select({ org: A.organizationId, user: A.userId, contractId: A.entityId })
    .from(A)
    .where(and(eq(A.action, "dpae.send"), eq(A.entityType, "employee_contract"), gte(A.createdAt, since)))
    .orderBy(desc(A.createdAt));
  const seen = new Set<string>();
  let checked = 0,
    filed = 0;
  for (const s of sends) {
    if (!s.org || !s.user || !s.contractId || seen.has(s.contractId)) continue;
    seen.add(s.contractId);
    const last = await lastSendOf(dbx, s.org, s.contractId);
    if (last?.result === "en_attente" && last.fluxId) {
      checked++;
      try {
        const r = await collectDpaeReceipt(
          { userId: s.user, organizationId: s.org, role: "owner", establishmentIds: null },
          s.contractId,
          dbx,
          fetchFn,
        );
        if (r) filed++;
      } catch (err) {
        console.warn("[dpae] accusé non lu", s.contractId, err instanceof Error ? err.message : err);
      }
    }
    try {
      await tellDpae(dbx, { org: s.org, user: s.user, contractId: s.contractId }, now);
    } catch (err) {
      console.error("[dpae] alerte", s.contractId, err);
    }
  }
  return { checked, filed };
}
