/**
 * Attestation de versement d'un acompte (v0.295, RH › Acomptes) : reçu PDF à remettre au salarié, avec la mention que
 * l'acompte sera déduit du salaire du mois concerné. Montants en chaîne décimale exacte (aucun flottant).
 */
import { aLieu } from "@/lib/format/lieu";
import { deMois } from "@/lib/home/dates";
import { nomFichier } from "@/lib/format/sans-accent";
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { loadEmployer } from "@/lib/services/team/hr-documents";
import { PayrollDeductionError, fmtAmount } from "@/lib/services/team/payroll-deductions";

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const fr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export async function advanceAttestationPdf(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.sensitive");
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new PayrollDeductionError("Acompte introuvable.", { code: "introuvable" });
  const T = schema.payrollDeductions,
    E = schema.employees;
  const [r] = await dbx
    .select({ d: T, e: E })
    .from(T)
    .innerJoin(E, eq(E.id, T.employeeId))
    .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)));
  if (!r || r.d.kind !== "acompte" || r.d.status !== "accepte" || !r.d.paidOn)
    throw new PayrollDeductionError("Acompte introuvable ou pas encore versé.", { code: "introuvable" });
  const { employer } = await loadEmployer(ctx, r.d.establishmentId, dbx);
  const name = `${r.e.firstName} ${r.e.lastName || r.e.birthName}`.trim();
  const month = `${MONTHS[Number(r.d.monthFrom.slice(5)) - 1]} ${r.d.monthFrom.slice(0, 4)}`;
  const blocks: Block[] = [
    {
      kind: "para",
      text: [
        employer.companyName,
        employer.establishmentName !== employer.companyName ? employer.establishmentName : null,
        employer.address,
        employer.siret ? `SIRET ${employer.siret}` : null,
      ]
        .filter(Boolean)
        .join("\n"),
    },
    { kind: "space", size: 18 },
    { kind: "title", text: "Attestation de versement d'acompte" },
    { kind: "space", size: 10 },
    {
      kind: "para",
      text: `${employer.companyName} atteste avoir versé à ${name} un acompte sur salaire de ${fmtAmount(r.d.amount)} le ${fr(r.d.paidOn)}, au titre du mois ${deMois(month)}.`,
    },
    {
      kind: "para",
      text: `Cet acompte sera déduit du salaire net du mois ${deMois(month)} et figurera sur le bulletin de paie correspondant.`,
    },
    ...(r.d.note
      ? [
          {
            kind: "para" as const,
            text: `Motif${r.d.requestedByEmployee ? " indiqué par le salarié" : ""} : ${r.d.note}`,
          },
        ]
      : []),
    { kind: "space", size: 18 },
    { kind: "para", text: `Fait ${aLieu(employer.city ?? "…")}, le ${fr(r.d.paidOn)}.` },
    { kind: "space", size: 14 },
    {
      kind: "signatures",
      left: ["L'employeur", employer.representativeName ?? ""],
      right: ["Le salarié", name, "« Reçu la somme de " + fmtAmount(r.d.amount) + " »"],
    },
  ];
  const bytes = await renderPdf(blocks, {
    title: "Attestation de versement d'acompte",
    author: employer.companyName ?? "ALTAIR",
    footer: "Document établi avec ALTAIR",
  });
  return {
    bytes,
    fileName: `attestation-acompte-${r.d.monthFrom}-${nomFichier(r.e.lastName ?? "")}.pdf`,
  };
}
