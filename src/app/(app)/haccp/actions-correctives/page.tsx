import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listCorrectiveActions } from "@/lib/services/haccp/haccp-corrective";
import { correctiveSourceLabel } from "@/lib/haccp/automation";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { closeCorrectiveActionAction, reportCorrectiveActionAction } from "../auto-actions";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtDateTime } from "@/lib/format/date-heure";

export const metadata: Metadata = { title: "Actions correctives HACCP" };

export default async function CorrectivePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const status = sp.vue === "closes" ? "closes" : "ouvertes";
  const canRecord = hasPermission(s.ctx, "haccp.record");
  const rows = est ? await listCorrectiveActions(s.ctx, [est.id], { status }) : [];
  const tab = (v: string, label: string) => (
    <Link
      href={`/haccp/actions-correctives?e=${est?.id ?? ""}${v === "ouvertes" ? "" : `&vue=${v}`}`}
      aria-current={status === v ? "page" : undefined}
      className={`rounded-btn border px-3 py-1.5 text-sm ${status === v ? "border-accent text-fg" : "border-border text-muted hover:text-fg"}`}
    >
      {label}
    </Link>
  );
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Actions correctives"
        description="ALTAIR ouvre ici, sans saisie, chaque écart qu'il détecte : sonde hors plage ou muette, relevés ou nettoyage de la veille non faits (les jours sans personne au planning ne comptent pas), produit à DLC dépassée encore en stock. L'équipe note l'action menée pour clore l'écart ; rien n'est jamais effacé."
        actions={
          <EstablishmentPicker
            action="/haccp/actions-correctives"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
          <div className="space-y-4">
            <div className="flex gap-2">
              {tab("ouvertes", "À traiter")}
              {tab("closes", "Closes")}
            </div>
            {!rows.length ? (
              <EmptyState title={status === "closes" ? "Aucune action close" : "Aucun écart à traiter"}>
                {status === "closes"
                  ? "Les actions closes apparaîtront ici avec l'action menée."
                  : "Tout est en ordre pour cet établissement."}
              </EmptyState>
            ) : (
              rows.map(({ action: a, closedByName, createdByName }) => (
                <Card key={a.id}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-fg">{a.title}</p>
                      <p className="text-xs text-muted">
                        {correctiveSourceLabel(a.source)} · détecté le {fmtDateTime(new Date(a.detectedAt))}
                        {createdByName ? ` par ${createdByName}` : " automatiquement"}
                      </p>
                    </div>
                    {a.closedAt ? <Badge tone="success">close</Badge> : <Badge tone="danger">à traiter</Badge>}
                  </div>
                  {a.detail && <p className="mt-2 text-sm text-muted">{a.detail}</p>}
                  {a.closedAt ? (
                    <p className="mt-3 rounded-xl border border-border bg-surface-2/60 p-3 text-sm">
                      <span className="font-medium">Action menée :</span> {a.actionTaken}
                      <span className="block text-xs text-muted">
                        {closedByName ?? "—"} · {fmtDateTime(new Date(a.closedAt))}
                      </span>
                    </p>
                  ) : (
                    canRecord && (
                      <ActionForm
                        action={closeCorrectiveActionAction}
                        hidden={{ id: a.id }}
                        submit="Clore avec cette action"
                        className="mt-3"
                      >
                        <Label htmlFor={`ca-${a.id}`} required>
                          Action menée
                        </Label>
                        <Input
                          id={`ca-${a.id}`}
                          name="actionTaken"
                          required
                          maxLength={1000}
                          placeholder="Ex. produits contrôlés à cœur et jetés, technicien appelé, porte réglée"
                        />
                      </ActionForm>
                    )
                  )}
                </Card>
              ))
            )}
          </div>
          {canRecord && (
            <Card className="xl:self-start">
              <CardTitle>Signaler un écart</CardTitle>
              <ActionForm
                action={reportCorrectiveActionAction}
                hidden={{ establishmentId: est.id }}
                submit="Enregistrer l'écart"
                reset
              >
                <div>
                  <Label htmlFor="ca-title" required>
                    Écart constaté
                  </Label>
                  <Input
                    id="ca-title"
                    name="title"
                    required
                    maxLength={200}
                    placeholder="Ex. colis de viande ouvert à la réception"
                  />
                </div>
                <div>
                  <Label htmlFor="ca-detail">Précisions</Label>
                  <Input id="ca-detail" name="detail" maxLength={1000} />
                </div>
              </ActionForm>
              <p className="mt-3 text-xs text-muted">
                Les mesures à prendre et les délais restent à définir dans votre plan de maîtrise sanitaire, à valider
                par un professionnel.
              </p>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
