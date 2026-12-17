import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { platformAccess } from "@/lib/services/platform/platform";
import { getPlatformRecipe } from "@/lib/services/platform/platform-supervision";
import { Money, formatEUR } from "@/lib/finance";
import { Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs } from "../../tabs";

export const metadata: Metadata = { title: "Fiche technique · Administration ALTAIR" };
export const dynamic = "force-dynamic";

const qty = (v: string) => Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 3 });

/** Une fiche technique d'un client, en lecture seule (v0.242). */
export default async function PlatformRecipePage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage();
  const access = await platformAccess(s.user.id);
  if (!access || !(access.admin || access.poles.includes("achats"))) notFound();
  const { id } = await params;
  const r = await getPlatformRecipe(s.user.id, id);
  if (!r) notFound();
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="fiches" admin={access.admin} achats />
      <Link
        href="/plateforme/fiches"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-accent"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Fiches techniques
      </Link>
      <div className="mb-4 flex flex-wrap items-baseline gap-x-4 gap-y-1" data-supervision-fiche>
        <h2 className="font-display text-xl font-bold text-fg">{r.name}</h2>
        <span className="text-sm text-muted">
          {r.organizationName} · {r.category} · {qty(r.portions)} portion{Number(r.portions) > 1 ? "s" : ""}
        </span>
        {r.sellingPriceTtc && (
          <span className="num ml-auto text-lg font-semibold text-fg">
            {formatEUR(Money.of(r.sellingPriceTtc))} TTC
          </span>
        )}
      </div>
      <Card className="mb-4 p-0 sm:p-0">
        {r.lines.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucun ingrédient" />
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <table className={tableClass} data-supervision-ingredients>
              <thead>
                <tr>
                  <th>Ingrédient</th>
                  <th className="text-right">Quantité</th>
                  <th className="text-right">Perte</th>
                </tr>
              </thead>
              <tbody>
                {r.lines.map((l, k) => (
                  <tr key={k}>
                    <td className="font-medium text-fg">
                      {l.name}
                      {l.subRecipe && <span className="ml-1.5 text-xs text-muted">(préparation)</span>}
                    </td>
                    <td className="num text-right">
                      {qty(l.quantity)} {l.unit}
                    </td>
                    <td className="num text-right">{l.wastePct ? `${qty(l.wastePct)} %` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {(r.steps.length > 0 || r.method) && (
        <Card>
          <h3 className="mb-2 text-sm font-semibold">Fabrication</h3>
          {r.steps.length > 0 ? (
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              {r.steps.map((x, k) => (
                <li key={k}>{x}</li>
              ))}
            </ol>
          ) : (
            <p className="whitespace-pre-line text-sm">{r.method}</p>
          )}
        </Card>
      )}
    </>
  );
}
