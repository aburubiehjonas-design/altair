import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { platformAccess } from "@/lib/services/platform/platform";
import { listAllRecipes, listSupervisionPlaces } from "@/lib/services/platform/platform-supervision";
import { Money, formatEUR } from "@/lib/finance";
import { Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateFr } from "../tabs";
import { SupervisionFilter, parsePlace } from "../supervision-filter";

export const metadata: Metadata = { title: "Fiches techniques · Administration ALTAIR" };
export const dynamic = "force-dynamic";

const qty = (v: string) => Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 2 });

/** Fiches techniques de tous les comptes, en lecture (v0.242). Une fiche appartient au compte : l'établissement choisi garde son client. */
export default async function PlatformRecipesPage({ searchParams }: { searchParams: Promise<{ lieu?: string }> }) {
  const s = await requirePage();
  const access = await platformAccess(s.user.id);
  if (!access || !(access.admin || access.poles.includes("achats"))) notFound();
  const sp = await searchParams;
  const [places, rows] = await Promise.all([
    listSupervisionPlaces(s.user.id),
    listAllRecipes(s.user.id, parsePlace(sp.lieu)),
  ]);
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="fiches" admin={access.admin} achats />
      <Card className="p-0 sm:p-0">
        <SupervisionFilter places={places} lieu={sp.lieu} />
        {rows.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucune fiche technique" />
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <table className={tableClass} data-supervision-fiches>
              <thead>
                <tr>
                  <th>Fiche</th>
                  <th>Client</th>
                  <th>Catégorie</th>
                  <th className="text-right">Portions</th>
                  <th className="text-right">Ingrédients</th>
                  <th className="text-right">Prix de vente TTC</th>
                  <th>Modifiée</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/plateforme/fiches/${r.id}`} className="font-medium text-fg hover:text-accent">
                        {r.name}
                      </Link>
                    </td>
                    <td>{r.organizationName}</td>
                    <td className="text-muted">{r.category}</td>
                    <td className="num text-right">{qty(r.portions)}</td>
                    <td className="num text-right">{r.ingredients}</td>
                    <td className="num text-right">
                      {r.sellingPriceTtc ? formatEUR(Money.of(r.sellingPriceTtc)) : "—"}
                    </td>
                    <td className="text-muted">{dateFr(r.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
