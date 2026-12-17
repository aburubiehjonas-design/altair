/**
 * Compte rendu d'entretien en PDF (v0.161), remis au salarié dans ses documents.
 * Pour l'entretien de parcours professionnel, une copie écrite doit être remise au salarié (C. trav. L6315-1).
 * v0.389 : fiche en 5 points (compétences, parcours, besoins de formation, souhaits d'évolution, information CPF/CEP),
 * cases de l'état des lieux et signatures tracées à l'écran par le salarié et le responsable.
 */
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { signedAtCaption } from "@/lib/documents/drawn-signature";
import { REVIEW_RULES, frDate, reviewKindLabel } from "./development";

export interface ReviewForPdf {
  kind: string;
  doneOn: string | null;
  summary: string | null;
  objectives: string | null;
  trainingWishes: string | null;
  employeeComment: string | null;
  competences?: string | null;
  career?: string | null;
  evolutionWishes?: string | null;
  checks?: { cpf?: boolean; formation?: boolean; certification?: boolean; progression?: boolean } | null;
  employeeSignature?: Uint8Array | null;
  employeeSignedAt?: Date | null;
  reviewerSignature?: Uint8Array | null;
  reviewerSignedAt?: Date | null;
  reviewer: string | null;
  employee: { firstName: string; lastName: string; team: string };
}

const yesNo = (v: boolean | undefined) => (v ? "Oui" : "Non");

export async function reviewReportPdf(r: ReviewForPdf): Promise<Uint8Array> {
  const name = `${r.employee.firstName} ${r.employee.lastName}`;
  const blocks: Block[] = [
    { kind: "title", text: reviewKindLabel(r.kind) },
    { kind: "subtitle", text: `${name} · ${r.employee.team} · ${frDate(r.doneOn)}` },
    { kind: "para", text: `Entretien mené par : ${r.reviewer ?? "Donnée manquante"}` },
  ];
  const section = (title: string, text: string | null | undefined) => {
    if (text) blocks.push({ kind: "heading", text: title }, { kind: "para", text });
  };
  section("1. Compétences et qualifications mobilisées, leur évolution possible", r.competences);
  section("2. Situation et parcours professionnels", r.career);
  section(r.competences || r.career ? "3. Besoins de formation" : "Souhaits de formation", r.trainingWishes);
  section("4. Souhaits d'évolution (reconversion, bilan de compétences, VAE)", r.evolutionWishes);
  if (r.checks?.cpf)
    blocks.push(
      { kind: "heading", text: "5. Compte personnel de formation (CPF)" },
      {
        kind: "para",
        text: "Le salarié a été informé de l'activation de son CPF, des abondements possibles de l'employeur et du conseil en évolution professionnelle (CEP).",
      },
    );
  if (r.kind === "etat_des_lieux")
    blocks.push(
      { kind: "heading", text: "État des lieux du parcours (8 ans)" },
      {
        kind: "para",
        text: `Au moins une formation non obligatoire suivie : ${yesNo(r.checks?.formation)}. Certification acquise (formation ou VAE) : ${yesNo(r.checks?.certification)}. Progression salariale ou professionnelle : ${yesNo(r.checks?.progression)}.`,
      },
    );
  section(r.competences || r.career ? "Autres remarques" : "Compte rendu", r.summary);
  section("Objectifs et perspectives d'évolution", r.objectives);
  section("Commentaire du salarié", r.employeeComment);
  if (r.kind === "professionnel" || r.kind === "etat_des_lieux")
    blocks.push({ kind: "space" }, { kind: "para", size: 8, text: `Cadre légal : ${REVIEW_RULES.source}` });
  blocks.push(
    { kind: "space", size: 18 },
    {
      kind: "signatures",
      left: ["Pour l'employeur", r.reviewer ?? ""],
      right: ["Le salarié", name],
      leftImage: r.reviewerSignature ?? null,
      rightImage: r.employeeSignature ?? null,
      leftCaption: r.reviewerSignature && r.reviewerSignedAt ? signedAtCaption(r.reviewerSignedAt) : undefined,
      rightCaption: r.employeeSignature && r.employeeSignedAt ? signedAtCaption(r.employeeSignedAt) : undefined,
    },
  );
  return renderPdf(blocks, {
    title: `${reviewKindLabel(r.kind)} - ${name}`,
    author: "ALTAIR",
    footer: `Compte rendu remis à ${name}`,
  });
}
