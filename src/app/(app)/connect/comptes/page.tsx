import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { ACCOUNT_STATE_LABEL, ACCOUNT_STATE_TONE, accountsToConnect } from "@/lib/services/account/accounts-setup";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, Input, Label, PageHeader, buttonClass } from "@/components/ui/primitives";
import { prefillFromSiretAction } from "./actions";

export const metadata: Metadata = { title: "Comptes à relier" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v.slice(0, 300) : null);

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("connect.view");
  const sp = await searchParams;
  const { items, linked, total, incompleteEstablishments } = await accountsToConnect(s.ctx);
  const canStructure = hasPermission(s.ctx, "structure.manage");
  const ok = one(sp.relie),
    err = one(sp.erreur);
  return (
    <>
      <PageHeader
        eyebrow="Mise en route"
        title="Comptes à relier"
        description="Reliez vos comptes une fois : ALTAIR remplit ensuite les modules tout seul, sans saisie. Chaque état est réel : rien n'est affiché « relié » sans un test réussi."
        actions={
          <Link href="/connect" className={buttonClass("secondary", "sm")}>
            Centre des connexions
          </Link>
        }
      />
      {ok && (
        <div className="mb-4">
          <Alert tone="success" title={ok} />
        </div>
      )}
      {err && (
        <div className="mb-4">
          <Alert tone="danger" title={err} />
        </div>
      )}
      <Card className="mb-4 p-4" data-accounts-progress={`${linked}/${total}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm">
            <strong className="num text-h2 font-bold leading-none tracking-[-0.035em] tabular-nums">{linked}</strong>{" "}
            sur {total} sources de données actives
          </p>
          <p className="text-xs text-muted">
            Relié, ou données déjà reçues par le mode de secours en attendant l&apos;accès de l&apos;éditeur.
          </p>
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.round((linked / total) * 100)}%` }} />
        </div>
      </Card>
      <ol className="grid gap-4">
        {items.map((i) => (
          <li key={i.key}>
            <Card className="p-4" data-account={i.key} data-state={i.state}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-lead font-semibold text-fg">{i.name}</h2>
                  <p className="mt-0.5 text-sm text-muted">{i.how}</p>
                </div>
                <Badge tone={ACCOUNT_STATE_TONE[i.state]}>{ACCOUNT_STATE_LABEL[i.state]}</Badge>
              </div>
              {i.detail && (
                <p className="mt-2 text-xs" data-account-detail>
                  {i.detail}
                </p>
              )}
              <p className="mt-2 text-xs text-muted">Remplit tout seul : {i.fills.join(" · ")}</p>
              {i.key === "entreprise" && canStructure && incompleteEstablishments.length > 0 && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {incompleteEstablishments.map((e) => (
                    <ActionForm
                      key={e.id}
                      action={prefillFromSiretAction}
                      hidden={{ establishmentId: e.id }}
                      submit="Remplir depuis le SIRET"
                      pending="Recherche…"
                      className="space-y-2 rounded-xl border border-border bg-surface-2/60 p-4"
                    >
                      <Label htmlFor={`siret-${e.id}`} required>
                        SIRET de « {e.name} »
                      </Label>
                      <Input
                        id={`siret-${e.id}`}
                        name="siret"
                        inputMode="numeric"
                        autoComplete="off"
                        placeholder="14 chiffres"
                        required
                        data-siret-input
                      />
                    </ActionForm>
                  ))}
                </div>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                {i.action && (
                  <Link
                    href={i.action.href}
                    prefetch={false}
                    className={buttonClass(i.state === "connected" ? "secondary" : "primary", "sm")}
                    data-account-action
                  >
                    {i.action.label}
                  </Link>
                )}
                {i.fallback && i.state !== "connected" && (
                  <Link href={i.fallback.href} className={buttonClass("secondary", "sm")}>
                    {i.fallback.label}
                  </Link>
                )}
                <Link
                  href={`/connect/${i.provider}`}
                  className="inline-flex min-h-6 items-center self-center text-xs text-muted underline"
                >
                  Détails
                </Link>
              </div>
            </Card>
          </li>
        ))}
      </ol>
    </>
  );
}
