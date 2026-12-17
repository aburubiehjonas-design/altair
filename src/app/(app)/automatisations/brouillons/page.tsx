import type { Metadata } from "next";
import Link from "next/link";
import { requireAnyPage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { DRAFT_KIND_LABEL, DRAFT_STATUS_LABEL, type DraftKind } from "@/lib/automations/rules";
import { listDrafts } from "@/lib/services/steering/automation-drafts";
import { listEstablishments } from "@/lib/services/account/structure";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { discardDraftAction } from "./actions";

export const metadata: Metadata = { title: "Brouillons à valider" };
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
const TABS = [
  ["pending", "À valider"],
  ["validated", "Validés"],
  ["discarded", "Écartés"],
  ["expired", "Expirés"],
] as const;

export default async function DraftsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requireAnyPage(["purchases.manage", "maintenance.manage"]);
  const sp = await searchParams;
  const status = TABS.some(([k]) => k === sp.statut) ? (sp.statut as string) : "pending";
  const ests = (await listEstablishments(s.ctx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  const est = typeof sp.e === "string" && ests.some((e) => e.id === sp.e) ? sp.e : "";
  const rows = await listDrafts(s.ctx, { status, establishmentIds: est ? [est] : undefined });
  const q = (k: string) => `/automatisations/brouillons?statut=${k}${est ? `&e=${est}` : ""}`;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Système"
        title="Brouillons à valider"
        description="Préparés par les automatisations : bons de commande, demandes d'avoir et demandes d'intervention. Rien n'existe dans les modules, rien n'est commandé, envoyé ni payé tant qu'une personne qui en a le droit ne l'a pas validé."
        actions={
          hasPermission(s.ctx, "automations.manage") ? (
            <Link href="/automatisations" className={btn}>
              Règles
            </Link>
          ) : undefined
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <nav aria-label="Statut" className="flex flex-wrap gap-1">
          {TABS.map(([k, label]) => (
            <Link
              key={k}
              href={q(k)}
              aria-current={k === status ? "page" : undefined}
              className={`${btn} ${k === status ? "aria-[current=page]:border-accent aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent" : ""}`}
            >
              {label}
            </Link>
          ))}
        </nav>
        {ests.length > 1 && (
          <form method="get" className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="statut" value={status} />
            <div className="min-w-0">
              <Label htmlFor="d-e">Établissement</Label>
              <Select id="d-e" name="e" defaultValue={est} className="h-11 lg:h-9">
                <option value="">Tous</option>
                {ests.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
            <button className={btn}>Filtrer</button>
          </form>
        )}
      </div>
      {rows.length === 0 ? (
        <EmptyState title={status === "pending" ? "Aucun brouillon à valider" : "Aucun brouillon"}>
          Les règles « Préparer un bon de commande, une demande d&apos;avoir ou une demande d&apos;intervention »
          déposent ici ce qu&apos;elles préparent.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {rows.map(({ d, establishmentName, decidedByName }) => (
            <li key={d.id}>
              <Card data-draft={d.title} className="min-w-0">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-muted">
                      {DRAFT_KIND_LABEL[d.kind as DraftKind] ?? d.kind} · {establishmentName}
                    </p>
                    <p className="break-words font-medium">{d.title}</p>
                    {d.summary && <p className="break-words text-sm text-fg/80">{d.summary}</p>}
                    <p className="mt-1 text-xs text-muted">
                      Préparé par la règle « {d.ruleName} » le {stamp(d.createdAt)}
                      {d.decidedAt && d.status !== "pending"
                        ? ` · ${DRAFT_STATUS_LABEL[d.status]?.toLowerCase()} le ${stamp(d.decidedAt)}${decidedByName ? ` par ${decidedByName}` : ""}`
                        : ""}
                      {d.discardReason ? ` · motif : ${d.discardReason}` : ""}
                    </p>
                  </div>
                  <Badge tone={d.status === "pending" ? "warning" : d.status === "validated" ? "success" : "neutral"}>
                    {DRAFT_STATUS_LABEL[d.status] ?? d.status}
                  </Badge>
                </div>
                <div className="mt-3 flex flex-wrap items-start gap-2">
                  <Link href={`/automatisations/brouillons/${d.id}`} className={btn}>
                    Ouvrir
                  </Link>
                  {d.status === "pending" && (
                    <details className="min-w-0 flex-1">
                      <summary className={`${btn} inline-flex cursor-pointer list-none`}>Écarter</summary>
                      <ActionForm
                        action={discardDraftAction}
                        hidden={{ id: d.id }}
                        submit="Écarter ce brouillon"
                        confirm="Écarter ce brouillon ? Il ne sera pas reproposé pour la même situation."
                        buttonClass={`${btn} text-danger`}
                        className="mt-2"
                      >
                        <div className="min-w-0">
                          <Label htmlFor={`dr-${d.id.slice(0, 8)}`} required>
                            Motif
                          </Label>
                          <Input
                            id={`dr-${d.id.slice(0, 8)}`}
                            name="reason"
                            required
                            minLength={3}
                            maxLength={500}
                            placeholder="Ex. déjà commandé par téléphone"
                          />
                        </div>
                      </ActionForm>
                    </details>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
