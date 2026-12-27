import { deLieu } from "@/lib/format/lieu";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { SHARE_DURATIONS } from "@/lib/services/compliance/compliance-share";
import { listHaccpShares } from "@/lib/services/haccp/haccp-inspector-share";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { HaccpShareForm, RevokeShare } from "./share-form";

export const metadata: Metadata = { title: "Accès contrôleur HACCP" };
const minus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const fr = (iso: string) => iso.split("-").reverse().join("/");
const DT = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
const dt = (d: Date) => DT.format(d);
const DURATION: Record<number, string> = { 1: "1 h", 4: "4 h", 24: "24 h", 72: "3 jours" };
const STATE = { actif: "Actif", expire: "Expiré", revoque: "Coupé", sans_auteur: "Ne s'ouvre plus" } as const;

export default async function HaccpInspectorPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const today = todayParis();
  const shares = est ? await listHaccpShares(s.ctx, est.id) : [];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Accès contrôleur"
        description="Pour un contrôle d'hygiène : un lien en lecture seule, limité au HACCP, à une période et à une durée."
        actions={
          <EstablishmentPicker
            action="/haccp/controleur"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <Card className="xl:self-start">
            <CardTitle>Donner un accès au contrôleur</CardTitle>
            <HaccpShareForm
              establishmentId={est.id}
              defaultFrom={minus(today, 90)}
              today={today}
              durations={SHARE_DURATIONS.map((h) => ({ hours: h, label: DURATION[h]! }))}
            />
            <p
              className="mt-4 rounded-xl border border-border bg-surface-2/60 p-3 text-xs leading-relaxed text-muted"
              data-testid="haccp-share-scope"
            >
              <strong className="text-fg">Ce que voit le contrôleur&nbsp;:</strong> uniquement le HACCP{" "}
              {deLieu(est.name)}, en lecture seule&nbsp;: la synthèse de la période (relevés, écarts, actions
              correctives), le dossier HACCP scellé en PDF et le plan de maîtrise sanitaire.{" "}
              <strong className="text-fg">Jamais&nbsp;:</strong> planning, salaires, fiches salariés, photos ou
              signatures du personnel. Chaque consultation est enregistrée&nbsp;; vous pouvez couper l&apos;accès à tout
              moment.
            </p>
          </Card>
          <Card className="xl:self-start">
            <CardTitle hint="30 derniers">Accès donnés</CardTitle>
            {!shares.length ? (
              <p className="text-sm text-muted">Aucun accès donné pour l&apos;instant.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {shares.map((x) => (
                  <li
                    key={x.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                    data-share={x.state}
                  >
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{x.label ?? "Sans destinataire"}</span>
                        <Badge
                          tone={x.state === "actif" ? "success" : x.state === "sans_auteur" ? "danger" : "neutral"}
                        >
                          {STATE[x.state]}
                        </Badge>
                      </span>
                      <span className="block text-xs text-muted">
                        Relevés du {fr(x.periodFrom!)} au {fr(x.periodTo!)} · créé le {dt(x.createdAt)} par{" "}
                        {x.createdByName}
                      </span>
                      <span className="block text-xs text-muted">
                        Jusqu&apos;au {dt(x.expiresAt)} · {x.accessCount} consultation{x.accessCount > 1 ? "s" : ""}
                        {x.lastAccessAt ? `, dernière le ${dt(x.lastAccessAt)}` : ""}
                      </span>
                      {x.state === "sans_auteur" && (
                        <span className="block text-xs font-semibold text-danger">
                          {x.createdByName} n&apos;a plus accès au HACCP de ce restaurant&nbsp;: donnez un nouvel accès.
                        </span>
                      )}
                    </span>
                    {(x.state === "actif" || x.state === "sans_auteur") && (
                      <RevokeShare establishmentId={est.id} id={x.id} />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
