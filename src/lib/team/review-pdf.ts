/**
 * Compte rendu d'entretien en PDF (v0.161), remis au salarié dans ses documents.
 * Pour l'entretien de parcours professionnel, une copie écrite doit être remise au salarié (C. trav. L6315-1).
 */
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { REVIEW_RULES, frDate, reviewKindLabel } from "./development";

export interface ReviewForPdf {
  kind: string; doneOn: string | null; summary: string | null; objectives: string | null; trainingWishes: string | null; employeeComment: string | null;
  reviewer: string | null; employee: { firstName: string; lastName: string; team: string };
}

export async function reviewReportPdf(r: ReviewForPdf): Promise<Uint8Array> {
  const name = `${r.employee.firstName} ${r.employee.lastName}`;
  const blocks: Block[] = [
    { kind: "title", text: reviewKindLabel(r.kind) },
    { kind: "subtitle", text: `${name} · ${r.employee.team} · ${frDate(r.doneOn)}` },
    { kind: "para", text: `Entretien mené par : ${r.reviewer ?? "Donnée manquante"}` },
    { kind: "heading", text: "Compte rendu" },
    { kind: "para", text: r.summary ?? "" },
  ];
  if (r.objectives) blocks.push({ kind: "heading", text: "Objectifs et perspectives d'évolution" }, { kind: "para", text: r.objectives });
  if (r.trainingWishes) blocks.push({ kind: "heading", text: "Souhaits de formation" }, { kind: "para", text: r.trainingWishes });
  if (r.employeeComment) blocks.push({ kind: "heading", text: "Commentaire du salarié" }, { kind: "para", text: r.employeeComment });
  if (r.kind === "professionnel" || r.kind === "etat_des_lieux") blocks.push({ kind: "space" }, { kind: "para", size: 8, text: `Cadre légal : ${REVIEW_RULES.source}` });
  blocks.push({ kind: "space", size: 18 }, { kind: "signatures", left: ["Pour l'employeur", r.reviewer ?? ""], right: ["Le salarié", name] });
  return renderPdf(blocks, { title: `${reviewKindLabel(r.kind)} - ${name}`, author: "ALTAIR", footer: `Compte rendu remis à ${name}` });
}
