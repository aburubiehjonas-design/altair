import { deNom } from "@/lib/format/lieu";
import { RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { getReview, listTrainings } from "@/lib/services/team/team-development";
import { frDate, reviewKindLabel } from "@/lib/team/development";
import { todayParis } from "@/lib/web/scope";
import { Alert, Card, CardTitle, PageHeader, buttonClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { fileInterviewPdfAction } from "../actions";
import { SheetForm } from "./sheet-form";

export const metadata: Metadata = { title: "RH · Fiche d'entretien" };

/** Fiche d'entretien (v0.389) : 5 questions simples, signée à l'écran par le salarié et le responsable, puis rangée dans son dossier. */
export default async function InterviewSheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.manage");
  const { id } = await params;
  const sp = await searchParams;
  const rv = await getReview(s.ctx, id);
  if (!rv) notFound();
  const e = typeof sp.e === "string" ? `?e=${sp.e}` : "";
  const name = `${rv.employee.firstName} ${rv.employee.lastName}`;
  const signed = !!rv.employeeSignedAt;
  const trainings =
    rv.kind === "etat_des_lieux" && !signed
      ? (
          await listTrainings(s.ctx, [rv.employee.establishmentId], todayParis(), {
            employeeId: rv.employee.id,
            includeExited: true,
          })
        ).rows.filter((t) => t.status === "realisee")
      : [];
  return (
    <>
      <RestaurantFiche id={rv.employee.establishmentId} />
      <PageHeader
        eyebrow="RH · Entretiens"
        title={`${reviewKindLabel(rv.kind)} · ${name}`}
        description={
          signed
            ? `Signée le ${frDate(rv.doneOn)}.`
            : `Remplir avec ${rv.employee.firstName}, puis signer tous les deux.`
        }
        actions={
          <Link href={`/rh/entretiens${e}`} className={buttonClass("secondary", "sm")}>
            Retour
          </Link>
        }
      />
      {rv.status === "annule" ? (
        <Alert tone="warning" title="Cet entretien a été annulé." />
      ) : signed ? (
        <Card data-review-signed>
          <CardTitle>Fiche signée</CardTitle>
          {rv.fileId ? (
            <p className="text-sm">Rangée dans le dossier {deNom(name)}.</p>
          ) : (
            <>
              <p className="mb-3 text-sm">
                Les signatures sont enregistrées, mais le PDF n&apos;est pas dans le dossier {deNom(name)}.
              </p>
              <ActionForm action={fileInterviewPdfAction} hidden={{ id: rv.id }} submit="Ranger le PDF signé" />
            </>
          )}
          {rv.fileId && (
            <a
              href={`/fichiers/${rv.fileId}`}
              target="_blank"
              rel="noopener"
              className={`${buttonClass("primary", "sm")} mt-3`}
            >
              PDF signé
            </a>
          )}
        </Card>
      ) : (
        <Card className="max-w-3xl">
          {trainings.length > 0 && (
            <div className="mb-4 rounded-xl bg-surface-2/70 p-3 text-xs" data-review-trainings>
              <p className="mb-1 font-semibold">Formations suivies</p>
              <ul>
                {trainings.map((t) => (
                  <li key={t.id}>
                    {t.title}
                    {t.doneOn ? ` · ${frDate(t.doneOn)}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <SheetForm
            id={rv.id}
            kind={rv.kind}
            employeeName={name}
            reviewerName={rv.reviewer ?? "Donnée manquante"}
            values={{
              competences: rv.competences ?? "",
              career: rv.career ?? "",
              trainingWishes: rv.trainingWishes ?? "",
              evolutionWishes: rv.evolutionWishes ?? "",
              employeeComment: rv.employeeComment ?? "",
              summary: rv.summary ?? "",
              checks: rv.checks ?? {},
            }}
          />
        </Card>
      )}
    </>
  );
}
