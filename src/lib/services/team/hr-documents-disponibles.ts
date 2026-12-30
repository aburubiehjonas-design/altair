/** Documents proposés sur la fiche du salarié. */
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { trialNotice } from "@/lib/team/templates";
import { amendmentNumber, chainToday, leavingChains, temporaryUntil } from "@/lib/team/hr";
import { HR_DOC_LABELS, NOT_GENERATED, missingFor, trialRenewalBlocked, type HrDocKind } from "@/lib/team/documents";
import { trameMissing } from "@/lib/team/contract-trames";
import { extensionText } from "@/lib/team/trial-extension";
import { renewedTrialEnds, trialExtension } from "@/lib/services/team/trial-renewals";

import { todayParis, load, trameFor, toData, notStarted, RENEWED_ONCE } from "@/lib/services/team/hr-documents-commun";

export interface AvailableDoc {
  kind: HrDocKind;
  contractId: string | null;
  label: string;
  detail: string;
  missing: string[];
  blocked: string | null;
  needsInput?: boolean;
  /** CDI rempli depuis la trame de l'établissement : Word disponible aussi. */ docx?: boolean;
}

/** Documents proposés sur la fiche : un contrat par embauche, un avenant par version modifiée, attestation, certificat si sorti. */
export async function availableDocuments(
  ctx: AccessContext,
  employeeId: string,
  dbx: DB = defaultDb,
): Promise<AvailableDoc[]> {
  assertPermission(ctx, "team.view");
  const { e, employer, person, chains } = await load(ctx, employeeId, dbx);
  const out: AvailableDoc[] = [];
  const t = todayParis();
  for (const { root, versions } of chains) {
    const trame = await trameFor(root, dbx, ctx.organizationId, e.establishmentId);
    const detail = `${root.kind.toUpperCase()} du ${root.startDate.split("-").reverse().join("/")}`;
    if (trame) {
      // Le NIR n'est vérifié que présent : il n'est déchiffré qu'à la génération.
      const missing = trameMissing(trame.bytes, {
        employer,
        person: { ...person, socialSecurity: e.socialSecurityEnc ? "•" : null },
        contract: toData(root),
        today: t,
        trameTitle: trame.trameTitle,
      });
      out.push({
        kind: "contrat",
        contractId: root.id,
        label: HR_DOC_LABELS.contrat,
        detail: `${detail} · trame de l'établissement`,
        missing,
        blocked: null,
        docx: true,
      });
    } else
      out.push({
        kind: "contrat",
        contractId: root.id,
        label: HR_DOC_LABELS.contrat,
        detail,
        missing: missingFor("contrat", employer, person, root),
        blocked: NOT_GENERATED[root.kind] ?? null,
      });
    versions.slice(1).forEach((v, i) => {
      // Retour d'un avenant temporaire : déjà écrit dans cet avenant, rien de plus à signer.
      if (temporaryUntil(versions[i]!, versions)) return;
      const until = temporaryUntil(v, versions);
      out.push({
        kind: "avenant",
        contractId: v.id,
        label: `${HR_DOC_LABELS.avenant} n° ${amendmentNumber(versions, i + 1)}`,
        detail: `effet au ${v.startDate.split("-").reverse().join("/")}${until ? `, jusqu'au ${until.split("-").reverse().join("/")}` : ""}`,
        missing: missingFor("avenant", employer, person, v, versions[i]!),
        blocked: NOT_GENERATED[root.kind] ?? null,
      });
    });
  }
  if (chains.length) {
    out.push({
      kind: "releve_heures",
      contractId: null,
      label: HR_DOC_LABELS.releve_heures,
      detail: "planning, pointages et absences du mois choisi",
      missing: missingFor("attestation", employer, person, null),
      blocked: null,
      needsInput: true,
    });
    out.push({
      kind: "attestation",
      contractId: null,
      label: HR_DOC_LABELS.attestation,
      detail: "datée du jour",
      missing: missingFor("attestation", employer, person, null),
      blocked: notStarted(chainToday(chains, t)!.root.startDate, t),
    });
    const last = chainToday(chains, t)!;
    for (const { root, versions } of leavingChains(chains, t)) {
      const end = versions[versions.length - 1]!.endDate!;
      const on = end.split("-").reverse().join("/");
      // Départ prévu ou passé : reçu pour solde de tout compte (projet, montants du dernier bulletin).
      out.push({
        kind: "solde_tout_compte",
        contractId: root.id,
        label: HR_DOC_LABELS.solde_tout_compte,
        detail: `fin de contrat le ${on} · montants du dernier bulletin de paie`,
        missing: missingFor("attestation", employer, person, null),
        blocked: null,
        needsInput: true,
      });
      if (end <= t)
        out.push({
          kind: "certificat",
          contractId: root.id,
          label: HR_DOC_LABELS.certificat,
          detail: `sortie le ${on}`,
          missing: missingFor("certificat", employer, person, null),
          blocked: null,
        });
    }
    const current = last.versions.find((v) => v.startDate <= t && (!v.endDate || v.endDate >= t));
    const base = missingFor("attestation", employer, person, null);
    if (current) {
      const renewed = (await renewedTrialEnds(ctx.organizationId, [last.root], dbx)).get(last.root.id);
      const trialEnd = renewed ?? last.root.trialEndDate;
      const away = trialEnd ? await trialExtension(ctx.organizationId, last.root, trialEnd, t, dbx) : null;
      const longer = away?.longer;
      if (trialEnd && (longer?.end ?? trialEnd) >= t) {
        const notice = trialNotice(last.root.startDate, t);
        const fr = (d: string) => d.split("-").reverse().join("/");
        // Le renouvellement se signe avant la fin d'origine : l'absence ne donne pas de délai de plus pour l'accord (choix prudent).
        if (trialEnd >= t)
          out.push({
            kind: "renouvellement_essai",
            contractId: last.root.id,
            label: HR_DOC_LABELS.renouvellement_essai,
            detail: `essai ${renewed ? "renouvelé " : ""}jusqu'au ${fr(trialEnd)}`,
            missing: base,
            blocked: renewed ? RENEWED_ONCE : trialRenewalBlocked(last.root),
          });
        out.push({
          kind: "fin_essai",
          contractId: last.root.id,
          label: HR_DOC_LABELS.fin_essai,
          detail: `essai jusqu'au ${fr(trialEnd)}${longer ? `, fin ${extensionText(longer)}` : ""} · délai à respecter : ${notice.label}, soit jusqu'au ${fr(notice.until)}`,
          missing: base,
          blocked: away?.refused ?? null,
          needsInput: true,
        });
      }
      out.push({
        kind: "avertissement",
        contractId: null,
        label: HR_DOC_LABELS.avertissement,
        detail: "retard, vol ou autre manquement",
        missing: base,
        blocked: null,
        needsInput: true,
      });
      out.push({
        kind: "acompte",
        contractId: null,
        label: HR_DOC_LABELS.acompte,
        detail: "montant et mois",
        missing: base,
        blocked: null,
        needsInput: true,
      });
    }
  }
  return out;
}
