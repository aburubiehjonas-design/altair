/**
 * Avenant temporaire (tour 167) : le retour aux conditions d'avant est un second avenant, écrit du même geste, le lendemain de la
 * fin. Chaque calcul lit déjà une version par période : rien d'autre n'a à connaître le caractère temporaire.
 */
import { and, eq, inArray } from "drizzle-orm";
import { type z } from "zod";
import { type DB, schema } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { isCalendarDay } from "@/lib/format/date-heure";
import { anneeInvraisemblable } from "@/lib/team/date-plausible";
import { isReturn, returnedTerms, temporary } from "@/lib/team/hr";
import { type contractSchema, TeamError } from "@/lib/services/team/team-commun";

type Row = typeof schema.employeeContracts.$inferSelect;
type Data = z.output<typeof contractSchema>;
const fr = (d: string) => d.split("-").reverse().join("/");

/** Le retour à écrire avec un avenant temporaire : les conditions de la version amendée, dès le lendemain de la fin. */
export function returnRow(amended: Row, data: Data, until: string, end: string | null, cancelExit: boolean) {
  if (!isCalendarDay(until)) throw new TeamError("Fin de l'avenant temporaire : date incomplète.");
  const annee = anneeInvraisemblable(until, { apres: 10 });
  if (annee) throw new TeamError(annee);
  if (until < data.startDate) throw new TeamError("L'avenant temporaire se termine avant sa date d'effet.");
  if (data.kind !== amended.kind)
    throw new TeamError(
      "Un avenant temporaire garde le type de contrat : retirez sa date de fin, ou le changement de type.",
    );
  // Le document à signer ne dit que la fin du provisoire : une prolongation du même geste n'y serait écrite nulle part.
  if (end !== amended.endDate && !(cancelExit && data.kind === "cdi"))
    throw new TeamError(
      "Un avenant temporaire ne change pas la fin du contrat : faites d'abord un avenant pour la fin du contrat, puis l'avenant temporaire.",
    );
  if (end && until >= end)
    throw new TeamError(`Le contrat se termine le ${fr(end)} : l'avenant temporaire doit finir avant cette date.`);
  return { ...returnedTerms(amended), startDate: addDays(until, 1) };
}

/**
 * Changement pendant un avenant temporaire (une hausse, un autre poste) : il court jusqu'à la fin prévue et le retour reste. Le
 * supprimer pour enregistrer la hausse faisait perdre les conditions d'avant. `null` : la version n'est pas suivie de son retour.
 */
export function returnKept(
  amended: Row | undefined,
  contracts: readonly Row[],
  data: Data,
  temporaryUntil: string | null | undefined,
): Row | null {
  const t = amended ? temporary(amended, contracts) : null;
  if (!amended || !t || t.back.amendsId !== amended.id) return null;
  if (data.startDate > t.until) return null;
  if (temporaryUntil && temporaryUntil !== t.until)
    throw new TeamError(
      `Un avenant temporaire est déjà en cours jusqu'au ${fr(t.until)} : laissez vide la date de fin, ce changement s'arrêtera le même jour.`,
    );
  if (data.kind !== amended.kind)
    throw new TeamError(
      `Le type de contrat ne change pas pendant un avenant temporaire : faites cet avenant après le ${fr(t.until)}.`,
    );
  if (data.kind !== "cdi" && data.endDate && data.endDate !== t.until && data.endDate !== t.back.endDate)
    throw new TeamError(
      `La fin du contrat ne change pas pendant un avenant temporaire : faites cet avenant après le ${fr(t.until)}.`,
    );
  return t.back;
}

/**
 * Conditions corrigées sur le contrat d'origine : les retours qui les reprennent les suivent, y compris celui d'un second avenant
 * temporaire fait après le premier (C02-348). Rien si un retour a été changé à part.
 */
export function returnsToFollow(c: Row, contracts: readonly Row[]): Row[] {
  const next = contracts.find((r) => isReturn(r, contracts, c.id));
  return next ? [next, ...returnsToFollow(next, contracts)] : [];
}

/**
 * Date du retour changée, ou retour supprimé : l'avenant temporaire à signer dit une autre fin. Signé, on refuse ; en attente de
 * signature, la demande est à refaire : renvoie les avenants dont elle est à annuler.
 */
export async function amendmentsTiedTo(
  back: Row,
  contracts: readonly Row[],
  organizationId: string,
  dbx: Pick<DB, "select">,
): Promise<string[]> {
  const ids = contracts.filter((v) => temporary(v, contracts)?.back.id === back.id).map((v) => v.id);
  if (!ids.length) return [];
  const signed = (await signedAmong(ids, organizationId, dbx)).size > 0;
  if (signed)
    throw new TeamError(
      `L'avenant temporaire signé prévoit ce retour le ${fr(back.startDate)} : il ne se supprime pas et garde sa date. Pour continuer autrement, corrigez ses conditions : il devient un avenant à faire signer.`,
    );
  return ids;
}

/**
 * Versions relues une fois le salarié tenu (contre-audit de la PR 3099) : un retour supprimé ou déplacé par un collègue depuis la
 * lecture laissait deux contrats se recouvrir. Rien n'est écrit si une date, un lien ou une condition a bougé.
 * `self` : le contrat en cours de correction, que chacun peut corriger à son tour ; seules les versions autour de lui comptent.
 */
export async function assertSameVersions(
  tx: Pick<DB, "select">,
  employeeId: string,
  read: readonly Row[],
  self?: string,
) {
  const C = schema.employeeContracts;
  const key = (rows: readonly Row[]) =>
    rows
      .filter((c) => c.id !== self)
      .map((c) => JSON.stringify([c.id, c.startDate, c.endDate, c.endReason, c.amendsId, returnedTerms(c)]))
      .sort()
      .join();
  const live = await tx.select().from(C).where(eq(C.employeeId, employeeId));
  if (key(live) !== key(read))
    throw new TeamError("Ce contrat vient de changer : rien n'est enregistré. Rechargez la page pour le voir.");
}

/**
 * Départ avant ces versions : l'avenant à supprimer d'abord, à la main. Null si rien ne peut l'être : un retour d'avenant
 * temporaire se retire seul, et un avenant signé (ou suivi d'un signé) ne se supprime pas à la main, le départ le retire donc
 * aussi, sinon il ne pouvait pas être enregistré. Le document signé et la trace au journal restent (C02-345).
 */
export async function amendmentToDelete(
  later: readonly Row[],
  contracts: readonly Row[],
  organizationId: string,
  dbx: Pick<DB, "select">,
): Promise<Row | null> {
  const last = later.filter((x) => !isReturn(x, contracts)).at(-1);
  if (!last) return null;
  const tied = contracts.filter((v) => temporary(v, contracts)?.back.id === last.id).map((v) => v.id);
  return (await signedAmong([last.id, ...tied], organizationId, dbx)).size ? null : last;
}

/** Avenants signés par le salarié dans ALTAIR, parmi ces versions. */
async function signedAmong(ids: string[], organizationId: string, dbx: Pick<DB, "select">) {
  if (!ids.length) return new Set<string>();
  const SR = schema.signatureRequests;
  const rows = await dbx
    .select({ id: SR.contractId })
    .from(SR)
    .where(
      and(
        eq(SR.organizationId, organizationId),
        inArray(SR.contractId, ids),
        eq(SR.kind, "avenant"),
        eq(SR.status, "signe"),
      ),
    );
  return new Set(rows.map((r) => r.id!));
}

/** Version qui court au dernier jour choisi, et celles d'après, qui n'auront pas lieu. */
export function versionEndedOn(asked: Row, contracts: readonly Row[], endDate: string) {
  const chain = [asked];
  for (let n = 0; n < 100; n++) {
    const next = contracts.find((x) => x.amendsId === chain.at(-1)!.id);
    if (!next) break;
    chain.push(next);
  }
  const target = chain.filter((x) => x.startDate <= endDate).at(-1) ?? asked;
  return { target, later: chain.slice(chain.indexOf(target) + 1) };
}
