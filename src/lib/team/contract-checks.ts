/**
 * Contrôles de contrat non bloquants (audit RH RHP-08, v0.597), affichés sur la fiche comme l'alerte SMIC : le porteur
 * reste libre d'enregistrer (principe du 08/12 : pas de règle bloquante), le cabinet tranche. Repères du Code du travail :
 * - CDD (motif ordinaire) : 18 mois au plus, renouvellements compris (L1242-8-1) ;
 * - contrat saisonnier : 9 mois au plus en HCR (Code du travail numérique, vérifié le 26/12/2026) ;
 * - CDD : deux renouvellements au plus (L1243-13-1) et un délai avant un nouveau CDD sur le même poste (L1244-3-1) ;
 * - période d'essai d'un CDI : 2 mois employé, 3 mois agent de maîtrise, 4 mois cadre, hors renouvellement (L1221-19) ;
 * - période d'essai d'un CDD : 1 jour par semaine, 2 semaines au plus si le contrat fait 6 mois ou moins, 1 mois sinon
 *   (L1242-10) ;
 * - temps partiel : 24 h par semaine au moins, sauf dérogation (étudiant de moins de 26 ans, demande écrite du salarié,
 *   accord de branche) (L3123-27 et suivants).
 */
import { pluriel } from "@/lib/format/pluriel";
import { contractChains } from "./hr";

export type CheckedContract = {
  kind: string;
  category: string;
  startDate: string;
  endDate: string | null;
  trialEndDate: string | null;
  weeklyHours: string | null;
};

const DAY = 86_400_000;
const days = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);
/** Date ISO + n mois (jour plafonné à la fin du mois). */
function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}
/**
 * Premier jour qui suit n mois : sans quantième équivalent, le délai finit au dernier jour du mois (31 août + 6 mois = fin
 * février, donc le 1er mars est le premier jour d'après, C02-153).
 */
export function afterMonths(iso: string, n: number): string {
  const same = addMonths(iso, n);
  return same.slice(8) === iso.slice(8)
    ? same
    : new Date(Date.parse(`${same}T12:00:00Z`) + DAY).toISOString().slice(0, 10);
}
const fr = (iso: string) => iso.split("-").reverse().join("/");

/**
 * Nom proposé pour un document généré, lu aussi par le salarié. Pour un document à compléter, le détail est une consigne au
 * responsable (« retard, vol ou autre manquement ») : il ne va pas dans le nom (C02-157).
 */
export const suggestedDocTitle = (m: { label: string; detail: string; needsInput: boolean }) =>
  (m.needsInput ? m.label : `${m.label} · ${m.detail}`).slice(0, 120);

export const CDI_TRIAL_MONTHS: Record<string, number> = { employe: 2, agent_maitrise: 3, cadre: 4 };

export function contractWarnings(c: CheckedContract): string[] {
  const out: string[] = [];
  if (c.kind === "cdd" && c.endDate && c.endDate >= afterMonths(c.startDate, 18))
    out.push(
      `CDD de plus de 18 mois (du ${fr(c.startDate)} au ${fr(c.endDate)}) : au-delà, risque de requalification en CDI (art. L1242-8-1).`,
    );
  if (c.kind === "saisonnier" && c.endDate && c.endDate >= afterMonths(c.startDate, 9))
    out.push(
      `Contrat saisonnier de plus de 9 mois (du ${fr(c.startDate)} au ${fr(c.endDate)}) : un emploi saisonnier dure 9 mois au plus, risque de requalification en CDI.`,
    );
  if (c.trialEndDate && c.trialEndDate >= c.startDate) {
    if (c.kind === "cdi") {
      const months = CDI_TRIAL_MONTHS[c.category] ?? 2;
      // Dernier jour permis : la veille du même quantième, n mois plus tard.
      const lastDay = new Date(Date.parse(`${afterMonths(c.startDate, months)}T12:00:00Z`) - DAY)
        .toISOString()
        .slice(0, 10);
      if (c.trialEndDate > lastDay)
        out.push(
          `Période d'essai jusqu'au ${fr(c.trialEndDate)} : plus de ${months} mois pour ce statut (art. L1221-19, hors renouvellement prévu par écrit).`,
        );
    } else if ((c.kind === "cdd" || c.kind === "saisonnier") && c.endDate) {
      // Mois du calendrier (C02-147) : du 1er juillet au 31 décembre font 6 mois, donc 2 semaines d'essai au plus, pas un mois.
      const long = c.endDate >= afterMonths(c.startDate, 6);
      const maxDays = long
        ? days(c.startDate, afterMonths(c.startDate, 1))
        : Math.min(14, Math.ceil((days(c.startDate, c.endDate) + 1) / 7));
      if (days(c.startDate, c.trialEndDate) + 1 > maxDays)
        out.push(
          `Période d'essai de CDD trop longue : ${long ? "1 mois au plus pour un contrat de plus de 6 mois" : `${pluriel(maxDays, "jour")} au plus pour ce contrat (1 jour par semaine, 2 semaines au plus jusqu'à 6 mois)`} (art. L1242-10).`,
        );
    }
  }
  const h = c.weeklyHours ? Number(c.weeklyHours) : null;
  if (h !== null && h > 0 && h < 24 && ["cdi", "cdd", "saisonnier"].includes(c.kind))
    out.push(
      `Temps partiel de ${String(h).replace(".", ",")} h par semaine, sous le minimum de 24 h : gardez la dérogation écrite (demande du salarié, étudiant de moins de 26 ans) (art. L3123-27).`,
    );
  return out;
}

interface CddVersion {
  id: string;
  amendsId: string | null;
  kind: string;
  cddReason: string | null;
  position: string;
  startDate: string;
  endDate: string | null;
  endReason: string | null;
}

/**
 * CDD qui se suivent (C02-223), pour les contrats en cours ou à venir. `versions` : avec leurs fins convenues
 * (`withAgreedEnds`), sinon un renouvellement ne se voit pas.
 * - plus de deux renouvellements (L1243-13-1) ;
 * - nouveau CDD trop tôt sur le même poste (L1244-3-1) : le tiers de la durée du contrat fini, la moitié sous 14 jours. Le
 *   délai se compte en jours d'ouverture ; ici en jours du calendrier, donc une alerte est sûre, mais un écart à peine
 *   suffisant n'en donne pas. Seulement entre deux CDD pour accroissement d'activité : remplacement, saison, usage et départ
 *   voulu par le salarié ont leurs exceptions (L1244-4-1).
 */
export function cddSequenceWarnings(versions: readonly CddVersion[], today: string): string[] {
  const out: string[] = [];
  const chains = contractChains([...versions])
    .map((ch) => ({ first: ch.root, last: ch.versions.at(-1)!, all: ch.versions }))
    .sort((a, b) => a.first.startDate.localeCompare(b.first.startDate));
  for (const [i, ch] of chains.entries()) {
    if (ch.last.kind !== "cdd" || (ch.last.endDate !== null && ch.last.endDate < today)) continue;
    const renewals = ch.all.filter((v, n) => {
      const before = ch.all[n - 1];
      return before?.kind === "cdd" && before.endDate && v.endDate && v.endDate > before.endDate;
    }).length;
    if (renewals > 2)
      out.push(
        `CDD du ${fr(ch.first.startDate)} renouvelé ${renewals} fois : deux renouvellements au plus, risque de requalification en CDI (art. L1243-13-1).`,
      );
    const prev = chains[i - 1];
    if (
      !prev?.last.endDate ||
      prev.last.endDate >= ch.first.startDate ||
      prev.last.endReason === "demission" ||
      prev.last.position.trim().toLowerCase() !== ch.first.position.trim().toLowerCase() ||
      ![prev.last, ch.first].every((v) => v.kind === "cdd" && v.cddReason === "accroissement")
    )
      continue;
    const length = days(prev.first.startDate, prev.last.endDate) + 1;
    const wait = Math.ceil(length / (length >= 14 ? 3 : 2));
    const gap = days(prev.last.endDate, ch.first.startDate) - 1;
    if (gap < wait)
      out.push(
        `CDD du ${fr(ch.first.startDate)} trop proche du précédent, fini le ${fr(prev.last.endDate)}, sur le même poste : ${gap ? `${pluriel(gap, "jour")} entre les deux` : "aucun jour entre les deux"}, il en faut au moins ${wait} d'ouverture, sauf si le salarié a refusé un renouvellement (art. L1244-3-1).`,
      );
  }
  return out;
}
