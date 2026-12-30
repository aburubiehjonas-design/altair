/** Contrat, avenant, certificat de travail et attestation : documents tirés des contrats, sans saisie. */
import { type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { type Block } from "@/lib/documents/pdf";
import { cdiDoc, extraDoc, hoursAmendmentDoc, titleAmendmentDoc, workAttestationDoc } from "@/lib/team/templates";
import { amendmentNumber, categoryLabel, chainToday, temporaryUntil, versionToday } from "@/lib/team/hr";
import {
  NOT_GENERATED,
  amendmentDoc,
  certificateDoc,
  contractDoc,
  missingFor,
  type HrDocKind,
  type Person,
} from "@/lib/team/documents";
import { TrameError, trameBlocks } from "@/lib/team/contract-trames";
import { withAgreedEnds } from "@/lib/services/team/contract-terms";
import { renewedTrialEnds, trialExtension } from "@/lib/services/team/trial-renewals";

import {
  HrDocumentError,
  trameFor,
  toData,
  notStarted,
  type DocOptions,
  type LoadedEmployee,
} from "@/lib/services/team/hr-documents-commun";

/** Ce que chaque document demande : la fiche lue, la personne telle que ce rôle peut la voir, le jour et les saisies. */
export interface DocRequest {
  ctx: AccessContext;
  dbx: DB;
  loaded: LoadedEmployee;
  person: Person;
  kind: HrDocKind;
  contractId: string | null;
  options: DocOptions;
  today: string;
  now: Date;
}

/** Avenant d'heures, de poste, ou général quand plusieurs clauses changent. */
function amendmentBlocks(
  { loaded: { employer }, person, now }: DocRequest,
  chain: LoadedEmployee["chains"][number],
  i: number,
): Block[] {
  const v = chain.versions[i]!;
  const until = temporaryUntil(v, chain.versions);
  const prev = toData(chain.versions[i - 1]!),
    // Fin d'un avenant temporaire : celle de l'avenant, pas un nouveau terme du contrat.
    next = until ? { ...toData(v), endDate: prev.endDate } : toData(v);
  const same = (a: unknown, b: unknown) => (a ?? "") === (b ?? "");
  const payOrHours =
    !same(prev.weeklyHours, next.weeklyHours) ||
    !same(prev.hourlyRateGross, next.hourlyRateGross) ||
    !same(prev.monthlyGross, next.monthlyGross);
  const otherTerms =
    !same(prev.kind, next.kind) ||
    !same(prev.level, next.level) ||
    !same(prev.step, next.step) ||
    !same(prev.category, next.category) ||
    !same(prev.mealBenefit, next.mealBenefit) ||
    (!payOrHours && !same(prev.partTimeSchedule, next.partTimeSchedule)) ||
    (next.kind !== "cdi" && !same(prev.endDate, next.endDate));
  return !otherTerms && payOrHours && prev.position === next.position
    ? hoursAmendmentDoc(employer, person, toData(chain.root), prev, next, now, until)
    : !otherTerms && !payOrHours && !until && prev.position !== next.position
      ? titleAmendmentDoc(employer, person, toData(chain.root), prev, next, now)
      : amendmentDoc(employer, person, toData(chain.root), prev, next, amendmentNumber(chain.versions, i), until);
}

export async function contractDocument(g: DocRequest): Promise<Block[]> {
  const { ctx, dbx, loaded, person, kind, contractId, options, today: t, now } = g;
  const { e, employer, chains } = loaded;
  let blocks: Block[];
  const chain = chains.find((ch) => ch.versions.some((v) => v.id === contractId));
  if (!chain) throw new HrDocumentError("Contrat introuvable.", { code: "introuvable" });
  if (NOT_GENERATED[chain.root.kind] && kind !== "certificat")
    throw new HrDocumentError(NOT_GENERATED[chain.root.kind]!);
  // Contrat et avenant se relisent avec leur terme d'origine, pas la veille de l'avenant suivant (C02-198).
  if (kind !== "certificat") {
    chain.versions = await withAgreedEnds(ctx.organizationId, chain.versions, dbx);
    chain.root = chain.versions.find((v) => v.id === chain.root.id)!;
  }
  const target = chain.versions.find((v) => v.id === contractId)!;
  const trame =
    kind === "contrat" ? await trameFor(toData(chain.root), dbx, ctx.organizationId, e.establishmentId) : null;
  const before = chain.versions[chain.versions.indexOf(target) - 1] ?? null;
  const missing = missingFor(kind, employer, person, target, before);
  if (missing.length) throw new HrDocumentError(`Informations manquantes : ${missing.join(" ; ")}.`);
  const extras = { team: e.team, mobilityArea: employer.mobilityArea };
  if (trame) {
    try {
      blocks = trameBlocks(trame.bytes, {
        employer,
        person,
        contract: toData(chain.root),
        today: t,
        trameTitle: trame.trameTitle,
      });
    } catch (err) {
      if (err instanceof TrameError) throw new HrDocumentError(err.message);
      throw err;
    }
  } else if (kind === "contrat")
    blocks =
      chain.root.kind === "cdi"
        ? cdiDoc(employer, person, toData(chain.root), extras, now)
        : chain.root.kind === "extra"
          ? extraDoc(employer, person, toData(chain.root), { ...extras, vacationHours: options.vacationHours }, now)
          : contractDoc(employer, person, toData(chain.root));
  else if (kind === "avenant") {
    const i = chain.versions.findIndex((v) => v.id === contractId);
    if (i < 1) throw new HrDocumentError("Ce contrat n'est pas un avenant.");
    blocks = amendmentBlocks(g, chain, i);
  } else {
    const last = chain.versions[chain.versions.length - 1]!;
    if (!last.endDate || last.endDate > t)
      throw new HrDocumentError("Le certificat de travail se remet à la fin du contrat.");
    blocks = certificateDoc(
      employer,
      person,
      chain.versions.map((v) => ({
        from: v.startDate,
        to: v.endDate ?? last.endDate!,
        position: v.position,
        classification: `${v.level ? `niveau ${v.level}${v.step ? ` échelon ${v.step}` : ""}, ` : ""}${categoryLabel(v.category).toLowerCase()}`,
      })),
      last.endDate,
      t,
      last.endReason !== "faute_lourde",
    );
  }
  return blocks;
}

export async function attestationDocument({ ctx, dbx, loaded, person, today: t, now }: DocRequest): Promise<Block[]> {
  const { employer, chains } = loaded;
  const missing = missingFor("attestation", employer, person, null);
  if (missing.length) throw new HrDocumentError(`Informations manquantes : ${missing.join(" ; ")}.`);
  const chain = chainToday(chains, t);
  if (!chain) throw new HrDocumentError("Aucun contrat : impossible d'attester l'emploi.");
  const early = notStarted(chain.root.startDate, t);
  if (early) throw new HrDocumentError(early);
  const last = chain.versions[chain.versions.length - 1]!;
  // Essai renouvelé et signé : il court encore, l'attestation ne le dit pas validé (C12-207).
  const renewed = (await renewedTrialEnds(ctx.organizationId, [chain.root], dbx)).get(chain.root.id);
  // Une absence pendant l'essai le repousse d'autant : pareil (C12-207).
  const trialEnd = renewed ?? chain.root.trialEndDate;
  const away = trialEnd ? await trialExtension(ctx.organizationId, chain.root, trialEnd, t, dbx) : null;
  return workAttestationDoc(
    employer,
    person,
    {
      hiredOn: chain.root.startDate,
      // Un avenant qui prend effet plus tard ne change pas encore le poste attesté.
      position: versionToday(chain.versions, t).position,
      trialEndDate: away?.longer?.end ?? trialEnd,
      endDate: last.endDate,
    },
    t,
    now,
  );
}
