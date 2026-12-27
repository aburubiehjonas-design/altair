/**
 * Renouvellements d'essai signés par le salarié (C02-155). Le contrat garde sa fin d'essai d'origine ; un renouvellement
 * signé avant cette date la repousse, un renouvellement refusé, annulé ou en attente ne change rien.
 */
import { and, eq, gte, inArray, ne } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { jourParis } from "@/lib/format/date-heure";
import { effectiveTrialEnd } from "@/lib/team/templates";
import { extendTrial, PROTECTED_LEAVE, protectedLeave, type TrialExtension } from "@/lib/team/trial-extension";

interface TrialContract {
  id: string;
  kind: string;
  category: string;
  startDate: string;
  trialEndDate: string | null;
}

/**
 * Fin d'essai réelle des contrats dont le renouvellement est signé (les autres sont absents du résultat). L'appelant a vérifié
 * les droits.
 */
export async function renewedTrialEnds(
  organizationId: string,
  contracts: readonly TrialContract[],
  dbx: Pick<DB, "select"> = defaultDb,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const withTrial = contracts.filter((c) => c.trialEndDate && c.kind === "cdi");
  if (!withTrial.length) return out;
  const S = schema.signatureRequests;
  const rows = await dbx
    .select({ contractId: S.contractId, signedAt: S.signedAt })
    .from(S)
    .where(
      and(
        eq(S.organizationId, organizationId),
        eq(S.kind, "renouvellement_essai"),
        eq(S.status, "signe"),
        inArray(
          S.contractId,
          withTrial.map((c) => c.id),
        ),
      ),
    );
  for (const c of withTrial) {
    const signed = rows.filter((r) => r.contractId === c.id && r.signedAt).map((r) => jourParis(r.signedAt!));
    const end = signed.map((d) => effectiveTrialEnd(c, d)).find((d) => d !== c.trialEndDate);
    if (end) out.set(c.id, end);
  }
  return out;
}

/** Absences posées d'un salarié depuis un jour. L'appelant a vérifié les droits. */
export async function employeeAbsences(
  organizationId: string,
  employeeId: string,
  since: string,
  dbx: Pick<DB, "select"> = defaultDb,
) {
  const P = schema.planningAbsences;
  return dbx
    .select({ date: P.date, kind: P.kind, part: P.part })
    .from(P)
    .where(and(eq(P.organizationId, organizationId), eq(P.employeeId, employeeId), gte(P.date, since)));
}

/**
 * Fin d'essai repoussée par les absences du salarié (C02-239), `trialEnd` : fin d'origine ou renouvelée ; `refused` : motif qui
 * interdit de rompre l'essai le jour `on` (C02-240). Droits déjà vérifiés.
 */
export async function trialExtension(
  organizationId: string,
  c: { employeeId: string; startDate: string },
  trialEnd: string,
  on: string,
  dbx: Pick<DB, "select"> = defaultDb,
): Promise<{ longer: TrialExtension | null; refused: string | null }> {
  const rows = await employeeAbsences(organizationId, c.employeeId, c.startDate, dbx);
  return {
    longer: extendTrial(c.startDate, trialEnd, rows),
    refused: protectedLeave(rows, on) ? PROTECTED_LEAVE : null,
  };
}

/**
 * Lettres de rupture d'essai envoyées depuis `since`, par contrat d'origine : jour du dernier envoi (C02-158). Une demande
 * annulée ne compte pas ; un refus de signer compte, la rupture n'a pas besoin de l'accord du salarié.
 */
export async function trialBreakLetters(
  organizationId: string,
  contractIds: readonly string[],
  since: string,
  dbx: Pick<DB, "select"> = defaultDb,
): Promise<Map<string, string>> {
  if (!contractIds.length) return new Map();
  const S = schema.signatureRequests;
  const rows = await dbx
    .select({ contractId: S.contractId, at: S.createdAt })
    .from(S)
    .where(
      and(
        eq(S.organizationId, organizationId),
        eq(S.kind, "fin_essai"),
        ne(S.status, "annule"),
        inArray(S.contractId, [...contractIds]),
        gte(S.createdAt, new Date(`${since}T00:00:00Z`)),
      ),
    )
    .orderBy(S.createdAt);
  return new Map(rows.map((r) => [r.contractId!, jourParis(r.at)]));
}
