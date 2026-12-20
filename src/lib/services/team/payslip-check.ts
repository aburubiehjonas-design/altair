/**
 * Contrôle des bulletins (v0.656, cahier RH §31) : chaque bulletin déposé pour le mois (dossier du salarié, catégorie
 * « bulletin ») est lu et rapproché de la dernière version des variables envoyée à la comptable. Rien n'est enregistré :
 * le contrôle est refait à chaque ouverture, à partir des fichiers chiffrés du dossier.
 *
 * Réservé à `team.sensitive` (les bulletins montrent les montants). ALTAIR ne fait pas la paie : un écart est « à
 * vérifier », jamais corrigé.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { openFileData } from "@/lib/team/file-crypt";
import { comparePayslip, readPayslip, type CheckItem, type PayslipVerdict } from "@/lib/team/payslip-check";
import type { VariableRow } from "@/lib/team/month-close";
import { DomainError } from "@/lib/errors";

export class PayslipCheckError extends DomainError {}
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Au-delà, le contrôle est découpé (temps de lecture des PDF). */
export const MAX_CHECKED_PAYSLIPS = 120;

/**
 * Texte d'un PDF, une ligne par ligne visuelle : les morceaux de texte de même hauteur sont réunis de gauche à droite,
 * séparés par un espace (une colonne de montants ne se colle pas au libellé). Un scan rend un texte vide.
 */
export async function pdfLines(bytes: Uint8Array): Promise<string> {
  try {
    const { getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const out: string[] = [];
    for (let p = 1; p <= Math.min(pdf.numPages, 6); p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const rows: { y: number; parts: { x: number; s: string }[] }[] = [];
      for (const it of content.items as { str?: string; transform?: number[] }[]) {
        if (!it.str?.trim() || !it.transform) continue;
        const x = it.transform[4]!,
          y = it.transform[5]!;
        const row = rows.find((r) => Math.abs(r.y - y) <= 2);
        if (row) row.parts.push({ x, s: it.str });
        else rows.push({ y, parts: [{ x, s: it.str }] });
      }
      rows.sort((a, b) => b.y - a.y);
      for (const r of rows)
        out.push(
          r.parts
            .sort((a, b) => a.x - b.x)
            .map((q) => q.s.trim())
            .join(" "),
        );
    }
    return out.join("\n");
  } catch {
    return "";
  }
}

export type PayslipCheckRow = {
  employeeId: string;
  name: string;
  fileId: string | null;
  fileName: string | null;
  verdict: PayslipVerdict | "manquant" | "sans_variables";
  items: CheckItem[];
};

/** Contrôle du mois : une ligne par salarié des variables envoyées (bulletin manquant compris) et par bulletin en plus. */
export async function payslipControl(ctx: AccessContext, establishmentId: string, month: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.sensitive");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!MONTH.test(month)) throw new PayslipCheckError("Mois invalide.");
  const C = schema.payrollMonthClosings;
  const [last] = await dbx
    .select({ version: C.version, sentAt: C.sentAt, snapshot: C.snapshot })
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), eq(C.month, month)))
    .orderBy(desc(C.version))
    .limit(1);
  const sent = (last?.snapshot ?? []) as VariableRow[];
  const E = schema.employees,
    F = schema.employeeFiles;
  const staff = await dbx
    .select({ id: E.id })
    .from(E)
    .where(and(eq(E.organizationId, ctx.organizationId), eq(E.establishmentId, establishmentId)));
  const ids = [...new Set([...staff.map((s) => s.id), ...sent.map((r) => r.employeeId)])];
  const files = ids.length
    ? await dbx
        .select({
          id: F.id,
          employeeId: F.employeeId,
          fileName: F.fileName,
          mime: F.mime,
          data: F.data,
          first: E.firstName,
          lastName: E.lastName,
        })
        .from(F)
        .innerJoin(E, eq(E.id, F.employeeId))
        .where(
          and(
            eq(F.organizationId, ctx.organizationId),
            eq(F.category, "bulletin"),
            eq(F.period, month),
            inArray(F.employeeId, ids),
          ),
        )
        .orderBy(desc(F.createdAt))
    : [];
  // Le dernier bulletin déposé pour chaque salarié (un bulletin rectificatif remplace le précédent).
  const latest = new Map<string, (typeof files)[number]>();
  for (const f of files) if (!latest.has(f.employeeId)) latest.set(f.employeeId, f);
  if (latest.size > MAX_CHECKED_PAYSLIPS)
    throw new PayslipCheckError(`Plus de ${MAX_CHECKED_PAYSLIPS} bulletins ce mois : contrôle trop long.`);
  const rows: PayslipCheckRow[] = [];
  const byId = new Map(sent.map((r) => [r.employeeId, r]));
  for (const r of sent) {
    const f = latest.get(r.employeeId);
    if (!f) {
      rows.push({
        employeeId: r.employeeId,
        name: r.name,
        fileId: null,
        fileName: null,
        verdict: "manquant",
        items: [],
      });
      continue;
    }
    const text = f.mime === "application/pdf" ? await pdfLines(new Uint8Array(openFileData(f.data))) : "";
    const c = comparePayslip(readPayslip(text), r.values);
    rows.push({ employeeId: r.employeeId, name: r.name, fileId: f.id, fileName: f.fileName, ...c });
  }
  // Bulletin d'un salarié absent des variables envoyées : montré, sans rapprochement possible.
  for (const [id, f] of latest) {
    if (byId.has(id)) continue;
    rows.push({
      employeeId: id,
      name: `${f.first} ${f.lastName ?? ""}`.trim(),
      fileId: f.id,
      fileName: f.fileName,
      verdict: "sans_variables",
      items: [],
    });
  }
  const order = { a_verifier: 0, illisible: 1, manquant: 2, sans_variables: 3, conforme: 4 } as const;
  rows.sort((a, b) => order[a.verdict] - order[b.verdict] || a.name.localeCompare(b.name, "fr"));
  return {
    month,
    sent: last ? { version: last.version, at: last.sentAt } : null,
    rows,
    counts: {
      conforme: rows.filter((r) => r.verdict === "conforme").length,
      aVerifier: rows.filter((r) => r.verdict === "a_verifier").length,
      illisible: rows.filter((r) => r.verdict === "illisible").length,
      manquant: rows.filter((r) => r.verdict === "manquant").length,
    },
  };
}
