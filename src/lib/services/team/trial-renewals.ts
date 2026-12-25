/**
 * Renouvellements d'essai signés par le salarié (C02-155). Le contrat garde sa fin d'essai d'origine ; un renouvellement
 * signé avant cette date la repousse, un renouvellement refusé, annulé ou en attente ne change rien.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { jourParis } from "@/lib/format/date-heure";
import { effectiveTrialEnd } from "@/lib/team/templates";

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
