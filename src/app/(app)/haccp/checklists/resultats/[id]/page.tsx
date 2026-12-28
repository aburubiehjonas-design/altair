import { entryNote } from "@/lib/haccp/offline-time";
import { RestaurantFiche } from "@/components/ui/lien-ici";
import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { checklistRunPhotoIndexes, getChecklistRun } from "@/lib/services/haccp/haccp-listes-controle";
import { HaccpError } from "@/lib/haccp/errors";
import { Alert, Badge, Card, PageHeader } from "@/components/ui/primitives";
import { PrintButton } from "@/components/ui/print-button";
import { cancelChecklistAction } from "../../../actions";
import { CancelForm } from "../../../cancel-form";
import { fmtDateTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Résultat de liste de contrôle" };
const LABEL = { oui: "Oui", non: "Non", na: "Non évalué" } as const;

export default async function ChecklistResultPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const { id } = await params;
  const sp = await searchParams;
  let row;
  try {
    row = await getChecklistRun(s.ctx, id);
  } catch (e) {
    if (e instanceof HaccpError || e instanceof PermissionDeniedError) notFound();
    throw e;
  }
  const r = row.run;
  const photos = r.photoCount > 0 ? await checklistRunPhotoIndexes(s.ctx, r.id) : [];
  return (
    <div className="max-w-2xl">
      <RestaurantFiche id={r.establishmentId} />
      <PageHeader
        eyebrow="ALTAIR HACCP · Liste de contrôle"
        title={r.templateName}
        meta={[row.establishmentName, fmtDateTime(r.doneAt), `par ${row.by}`, entryNote(r.doneAt, r.createdAt)]
          .filter(Boolean)
          .join(" · ")}
        actions={
          <>
            <PrintButton pdf={`/haccp/checklists/resultats/${r.id}/pdf`} />
            <Link
              href={`/haccp/checklists?e=${r.establishmentId}`}
              className="inline-flex min-h-11 items-center text-sm text-muted hover:text-fg"
            >
              Listes de contrôle
            </Link>
          </>
        }
      />
      {sp.ok === "1" && (
        <div className="mb-4">
          <Alert tone={r.noCount > 0 && !r.cancelledAt ? "warning" : "success"} title="Liste de contrôle enregistrée.">
            {r.noCount > 0 && !r.cancelledAt && (
              <>
                Un écart est ouvert : un responsable vérifie et le clôt dans{" "}
                <Link href={`/haccp/actions-correctives?e=${r.establishmentId}`} className="underline">
                  Actions correctives
                </Link>
                .
              </>
            )}
          </Alert>
        </div>
      )}
      {r.cancelledAt && (
        <div className="mb-4">
          <Alert tone="warning" title={`Annulée le ${fmtDateTime(r.cancelledAt)}`}>
            {r.cancelReason}
          </Alert>
        </div>
      )}
      <Card>
        <p className="mb-3 text-sm">
          <span className="text-success">{r.yesCount} oui</span> ·{" "}
          <span className={r.noCount ? "text-danger" : ""}>{r.noCount} non</span> ·{" "}
          {pluriel(r.naCount, "non évalué", "non évalués")}
        </p>
        <ol className="divide-y divide-border/60">
          {r.answers.map((a, i) => (
            <li key={i} className="flex items-start justify-between gap-3 py-2.5">
              <div>
                <p className="text-sm">
                  {i + 1}. {a.label}
                </p>
                {a.comment && <p className="text-xs text-muted">{a.comment}</p>}
                {photos.includes(i) && (
                  <a href={`/haccp/checklists/resultats/${r.id}/photo/${i}`} target="_blank" rel="noreferrer">
                    <Img
                      src={`/haccp/checklists/resultats/${r.id}/photo/${i}?taille=miniature`}
                      alt={`Photo de preuve : ${a.label}`}
                      className="mt-2 h-24 w-32 rounded-xl border border-border object-cover"
                    />
                  </a>
                )}
              </div>
              <Badge tone={a.answer === "oui" ? "success" : a.answer === "non" ? "danger" : "neutral"}>
                {LABEL[a.answer]}
              </Badge>
            </li>
          ))}
        </ol>
        {r.comment && <p className="mt-3 text-sm text-muted">{r.comment}</p>}
        {hasPermission(s.ctx, "haccp.manage") && !r.cancelledAt && (
          <div className="mt-4 print:hidden">
            <CancelForm id={r.id} action={cancelChecklistAction} label="Annuler cette liste de contrôle" />
          </div>
        )}
      </Card>
    </div>
  );
}
