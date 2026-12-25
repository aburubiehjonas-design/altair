/**
 * Vérification complète de Pennylane (Finance lot 0, 14/12/2026) : chaque donnée utile à ALTAIR est demandée une fois
 * (une seule pièce par liste, GET uniquement) et le résultat est gardé avec la connexion, sans aucune valeur lue :
 * seulement l'état, une phrase et les noms des champs reçus (pour corriger la lecture si Pennylane les nomme autrement).
 * Lancée seule après l'enregistrement d'un jeton, puis à la demande (« Vérifier »).
 * Droit : connect.manage (comme le test du jeton) ; établissement contrôlé, organisation filtrée ; journalisée.
 */
import { eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { openPennylaneToken } from "@/lib/pennylane/token";
import { PennylaneError, pennylaneGet, type Fetcher } from "@/lib/pennylane/client";
import {
  CHECKS,
  evaluate,
  failure,
  firstItem,
  noInvoice,
  type CheckDef,
  type CheckResult,
  type Diagnostic,
} from "@/lib/pennylane/diagnostic";
import { connection, mergeConfig } from "@/lib/services/finance/pennylane-commun";
import { writeAudit } from "@/lib/services/core/audit";

/** Pause entre deux appels : Pennylane accepte 25 requêtes toutes les 5 secondes par jeton. */
const PAUSE_MS = 250;
const pause = (fetcher?: Fetcher) =>
  fetcher || process.env.ALTAIR_PENNYLANE_TRANSPORT === "mock"
    ? Promise.resolve()
    : new Promise((r) => setTimeout(r, PAUSE_MS));

function params(def: CheckDef, today: string): Record<string, string> {
  if (def.code === "trial_balance")
    return { period_start: `${today.slice(0, 4)}-01-01`, period_end: today, limit: "5" };
  if (def.code === "me" || def.code === "suppliers") return {};
  return { limit: "1" };
}

/** Lance toutes les vérifications et les garde avec la connexion. `today` : AAAA-MM-JJ (Paris). */
export async function diagnosePennylane(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<Diagnostic> {
  assertPermission(ctx, "connect.manage");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today))
    throw new PennylaneError("Date du jour incomplète : choisissez le jour, le mois et l'année.");
  const c = await connection(ctx, establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled")
    throw new PennylaneError("Pennylane n'est pas connecté pour cet établissement.");
  const token = openPennylaneToken(c.secretEnc);
  const results: CheckResult[] = [];
  let invoice: Record<string, unknown> | null = null;
  let invoiceFailed = false;
  let firstLine: Record<string, unknown> | null = null;

  for (const def of CHECKS) {
    if (def.needsInvoice && !invoice) {
      results.push(
        invoiceFailed
          ? { ...noInvoice(def), detail: "Factures fournisseurs non lues : vérification impossible." }
          : noInvoice(def),
      );
      continue;
    }
    // Données lues dans la facture ou ses lignes, sans nouvel appel.
    if (!def.path) {
      results.push(evaluate(def, def.code === "line_quantities" ? firstLine : invoice));
      continue;
    }
    const supplier =
      invoice?.supplier && typeof invoice.supplier === "object"
        ? (invoice.supplier as Record<string, unknown>).id
        : null;
    if (def.path.includes("{supplier}") && (supplier === null || supplier === undefined)) {
      results.push({ ...noInvoice(def), detail: "Facture sans fournisseur : vérification impossible." });
      continue;
    }
    const path = def.path
      .replace("{id}", encodeURIComponent(String(invoice?.id ?? "")))
      .replace("{supplier}", encodeURIComponent(String(supplier ?? "")));
    try {
      const body = await pennylaneGet(token, path, params(def, today), fetcher);
      const item = firstItem(body);
      if (def.code === "supplier_invoices") invoice = item;
      if (def.code === "invoice_lines") firstLine = item;
      results.push(evaluate(def, item));
    } catch (e) {
      if (!(e instanceof PennylaneError)) throw e;
      if (def.code === "supplier_invoices") invoiceFailed = true;
      results.push(failure(def, e.status, e.message));
      // Jeton refusé : inutile d'insister.
      if (e.status === 401) {
        for (const rest of CHECKS.slice(CHECKS.indexOf(def) + 1)) results.push(failure(rest, 401, e.message));
        break;
      }
    }
    await pause(fetcher);
  }

  const diagnostic: Diagnostic = { at: new Date().toISOString(), checks: results };
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.integrationConnections)
      .set({ publicConfig: mergeConfig({ lastDiagnostic: diagnostic }) })
      .where(eq(schema.integrationConnections.id, c.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.diagnostic",
      entityType: "integration",
      entityId: c.id,
      after: { establishmentId, statuses: Object.fromEntries(results.map((r) => [r.code, r.status])) },
    });
  });
  return diagnostic;
}
