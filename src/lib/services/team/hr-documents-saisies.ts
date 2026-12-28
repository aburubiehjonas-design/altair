/** Documents qui demandent une saisie : relevé d'heures, solde de tout compte, avertissement, essai, acompte. */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { isCalendarDay } from "@/lib/format/date-heure";
import { type Block } from "@/lib/documents/pdf";
import { D } from "@/lib/finance";
import {
  SETTLEMENT_LINES,
  WARNING_KINDS,
  advanceRequestDoc,
  finalSettlementDoc,
  trialEndDoc,
  trialRenewalDoc,
  warningDoc,
} from "@/lib/team/templates";
import { chainToday } from "@/lib/team/hr";
import { missingFor, trialRenewalBlocked } from "@/lib/team/documents";
import { renewedTrialEnds, trialExtension } from "@/lib/services/team/trial-renewals";

import {
  HrDocumentError,
  toData,
  parseAmount,
  RENEWED_ONCE,
  type DocOptions,
} from "@/lib/services/team/hr-documents-commun";
import type { DocRequest } from "@/lib/services/team/hr-documents-contrats";
import { timesheetDocument } from "@/lib/services/team/hr-documents-heures";

type Chain = DocRequest["loaded"]["chains"][number];

function settlementBlocks({ loaded: { employer }, person, options, now }: DocRequest, chain: Chain): Block[] {
  const last = chain.versions[chain.versions.length - 1]!;
  if (!last.endDate) throw new HrDocumentError("Renseignez d'abord la date de fin du contrat.");
  const amounts = Object.fromEntries(
    SETTLEMENT_LINES.map((l) => [
      l.code,
      parseAmount(options[`stc_${l.code}` as keyof DocOptions], l.label.toLowerCase()),
    ]).filter(([, v]) => v),
  ) as Record<string, D>;
  return finalSettlementDoc(
    employer,
    person,
    {
      hiredOn: chain.root.startDate,
      endDate: last.endDate,
      position: last.position,
      contractKind: chain.root.kind,
      amounts,
    },
    now,
  );
}

function warningBlocks({ loaded: { employer }, person, options, today: t, now }: DocRequest, chain: Chain): Block[] {
  const wk = WARNING_KINDS.find((w) => w.code === options.warningKind)?.code ?? "retard";
  const rank = options.rank === "2" ? 2 : options.rank === "3" ? 3 : 1;
  if (!options.date || !isCalendarDay(options.date) || options.date > t)
    throw new HrDocumentError("Date des faits obligatoire (passée ou du jour).");
  if (options.date < chain.root.startDate)
    throw new HrDocumentError(
      `Les faits ne peuvent pas être antérieurs à l'embauche, le ${chain.root.startDate.split("-").reverse().join("/")}.`,
    );
  const detail = (options.detail ?? "").trim().slice(0, 1500);
  if (wk !== "retard" && detail.length < 10) throw new HrDocumentError("Décrivez précisément les faits constatés.");
  return warningDoc(employer, person, { kind: wk, rank, date: options.date, detail }, now);
}

/** Fin ou renouvellement de la période d'essai. */
async function trialBlocks(g: DocRequest, chain: Chain): Promise<Block[]> {
  const { ctx, dbx, person, kind, options, today: t, now } = g;
  const { employer } = g.loaded;
  const root = chain.root;
  if (!root.trialEndDate) throw new HrDocumentError("Le contrat ne prévoit pas de période d'essai.");
  const renewed = (await renewedTrialEnds(ctx.organizationId, [root], dbx)).get(root.id) ?? null;
  const trialEnd = renewed ?? root.trialEndDate;
  const away = kind === "fin_essai" ? await trialExtension(ctx.organizationId, root, trialEnd, t, dbx) : null;
  const longer = away?.longer;
  const lastDay = longer?.end ?? trialEnd;
  if (lastDay < t) throw new HrDocumentError("La période d'essai est déjà terminée.");
  if (away?.refused) throw new HrDocumentError(away.refused);
  if (kind === "fin_essai") {
    if (!options.endDate || !isCalendarDay(options.endDate) || options.endDate < t || options.endDate > lastDay)
      throw new HrDocumentError("Date de fin : entre aujourd'hui et la fin de la période d'essai.");
    return trialEndDoc(employer, person, toData(root), options.endDate, now, renewed, longer ?? null);
  } else {
    const refused = renewed ? RENEWED_ONCE : trialRenewalBlocked(root);
    if (refused) throw new HrDocumentError(refused);
    return trialRenewalDoc(employer, person, toData(root), now);
  }
}

function advanceBlocks(
  { loaded: { employer }, person, options, now }: DocRequest,
  chain: Chain,
  current: Chain["versions"][number],
): Block[] {
  const amount = options.amount ? typedNumber(options.amount) : "";
  if (amount && !/^\d{1,6}(\.\d{1,2})?$/.test(amount)) throw new HrDocumentError("Montant illisible (ex. 150,50).");
  const month = options.month && /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(options.month) ? options.month : null;
  return advanceRequestDoc(
    employer,
    person,
    { position: current.position, hiredOn: chain.root.startDate, amount: amount ? new D(amount) : null, month },
    now,
  );
}

export async function inputDocument(g: DocRequest): Promise<{ blocks: Block[]; titleSuffix: string }> {
  const { loaded, person, kind, contractId, today: t } = g;
  const { employer, chains } = loaded;
  const missing = missingFor("attestation", employer, person, null);
  if (missing.length) throw new HrDocumentError(`Informations manquantes : ${missing.join(" ; ")}.`);
  // Le solde de tout compte est celui du contrat choisi, même après une réembauche (C12-208).
  const chosen = kind === "solde_tout_compte" ? contractId : null;
  const chain = chosen ? chains.find((ch) => ch.versions.some((v) => v.id === chosen)) : chainToday(chains, t);
  if (!chain && chosen) throw new HrDocumentError("Contrat introuvable.", { code: "introuvable" });
  if (!chain) throw new HrDocumentError("Aucun contrat pour ce salarié.");
  const current =
    chain.versions.find((v) => v.startDate <= t && (!v.endDate || v.endDate >= t)) ??
    chain.versions[chain.versions.length - 1]!;
  if (kind === "releve_heures") return timesheetDocument(g);
  const blocks =
    kind === "solde_tout_compte"
      ? settlementBlocks(g, chain)
      : kind === "avertissement"
        ? warningBlocks(g, chain)
        : kind === "fin_essai" || kind === "renouvellement_essai"
          ? await trialBlocks(g, chain)
          : advanceBlocks(g, chain, current);
  return { blocks, titleSuffix: "" };
}
