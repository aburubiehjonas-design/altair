import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { triggerLabel } from "@/lib/automations/rules";
import { listApprovals } from "@/lib/services/steering/automations";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { decideApprovalAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Situations à valider" };
const btn =
  "inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/** AUTO-ADV-003 : la personne désignée valide (les destinataires sont prévenus) ou refuse avec un motif. */
export default async function ApprovalsPage() {
  const s = await requirePage();
  const { pending, done } = await listApprovals(s.ctx);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Système"
        title="Situations à valider"
        description="Les règles d'automatisation avec validation vous soumettent d'abord ce qu'elles ont repéré. Valider prévient les destinataires de la règle (chacun ne reçoit que ce qu'il a le droit de voir) ; refuser demande un motif et ne prévient personne."
        actions={
          hasPermission(s.ctx, "automations.manage") ? (
            <Link href="/automatisations" className={btn}>
              Règles
            </Link>
          ) : undefined
        }
      />
      {pending.length === 0 ? (
        <EmptyState title="Rien à valider">
          Les situations à valider arrivent aussi dans la cloche (catégorie « Situations à valider »).
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {pending.map(({ a, rule, trigger, recipients }) => (
            <Card key={a.id} data-approval>
              <div className="min-w-0">
                <p className="font-medium">{a.title}</p>
                {a.detail && <p className="text-sm text-muted">{a.detail}</p>}
                <p className="mt-1 text-xs text-muted">
                  Règle « {rule} » · {triggerLabel(trigger)} · repérée le {stamp(a.createdAt)} ·{" "}
                  {pluriel(recipients.length, "destinataire")}
                  {a.href ? (
                    <>
                      {" "}
                      ·{" "}
                      <Link href={a.href} className="text-accent underline">
                        voir
                      </Link>
                    </>
                  ) : null}
                </p>
              </div>
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <ActionForm
                  action={decideApprovalAction}
                  hidden={{ id: a.id, decision: "approve" }}
                  submit="Valider et prévenir"
                  pending="Envoi…"
                  buttonClass="inline-flex h-11 items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50 lg:h-9"
                  className="space-y-1"
                />
                <ActionForm
                  action={decideApprovalAction}
                  hidden={{ id: a.id, decision: "reject" }}
                  submit="Refuser"
                  pending="…"
                  buttonClass={`${btn} text-danger`}
                  className="flex flex-wrap items-end gap-2 space-y-0"
                >
                  <div className="min-w-0">
                    <Label htmlFor={`why-${a.id.slice(0, 8)}`} required>
                      Motif du refus
                    </Label>
                    <Input
                      id={`why-${a.id.slice(0, 8)}`}
                      name="reason"
                      required
                      minLength={3}
                      maxLength={300}
                      placeholder="Ex. déjà réglé"
                      className="h-11 lg:h-9"
                    />
                  </div>
                </ActionForm>
              </div>
            </Card>
          ))}
        </div>
      )}
      {done.length > 0 && (
        <Card className="mt-6">
          <h2 className="mb-2 text-body font-semibold text-fg">Déjà traitées</h2>
          <ul className="divide-y divide-border text-sm">
            {done.map(({ a, rule }) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 py-2">
                <Badge tone={a.status === "approved" ? "success" : "neutral"}>
                  {a.status === "approved" ? "Validée" : "Refusée"}
                </Badge>
                <span className="min-w-0 flex-1">
                  {a.title}{" "}
                  <span className="text-xs text-muted">
                    · {rule}
                    {a.decidedAt ? ` · ${stamp(a.decidedAt)}` : ""}
                    {a.status === "approved"
                      ? ` · ${pluriel(a.delivered, "prévenu")}`
                      : a.reason
                        ? ` · motif : ${a.reason}`
                        : ""}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
