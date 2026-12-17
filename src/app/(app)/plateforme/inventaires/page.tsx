import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { platformAccess } from "@/lib/services/platform/platform";
import { listAllInventories } from "@/lib/services/platform/platform-inventories";
import { Money, formatEUR } from "@/lib/finance";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateFr, dateTimeFr } from "../tabs";
import { SupervisionFilter, parsePlace } from "../supervision-filter";
import { listSupervisionPlaces } from "@/lib/services/platform/platform-supervision";

export const metadata: Metadata = { title: "Inventaires · Administration ALTAIR" };
export const dynamic = "force-dynamic";

/** Inventaires de tous les comptes, en lecture (super-administrateur ou pôle Achats). */
export default async function PlatformInventoriesPage({
  searchParams,
}: {
  searchParams: Promise<{ lieu?: string; etat?: string }>;
}) {
  const s = await requirePage();
  const access = await platformAccess(s.user.id);
  if (!access || !(access.admin || access.poles.includes("achats"))) notFound();
  const sp = await searchParams;
  // v0.242 : filtre par client ou par établissement, comme les commandes, avoirs et fiches techniques.
  const [places, rows] = await Promise.all([
    listSupervisionPlaces(s.user.id),
    listAllInventories(s.user.id, { ...parsePlace(sp.lieu), status: sp.etat }),
  ]);
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="inventaires" admin={access.admin} achats />
      <Card className="p-0 sm:p-0">
        <SupervisionFilter
          places={places}
          lieu={sp.lieu}
          etat={sp.etat}
          states={{ validated: "Validés", draft: "En cours" }}
        />
        {rows.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucun inventaire" />
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <table className={tableClass} data-inventaires>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Client</th>
                  <th>Établissement</th>
                  <th>Libellé</th>
                  <th className="text-right">Produits</th>
                  <th className="text-right">Valeur HT</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/plateforme/inventaires/${r.id}`} className="font-medium text-fg hover:text-accent">
                        {dateFr(new Date(`${r.countDate}T12:00:00Z`))}
                      </Link>
                    </td>
                    <td>{r.organizationName}</td>
                    <td className="text-muted">{r.establishmentName}</td>
                    <td className="text-muted">{r.label ?? "—"}</td>
                    <td className="num text-right">{r.lines}</td>
                    <td className="num text-right">{r.totalValue ? formatEUR(Money.of(r.totalValue)) : "—"}</td>
                    <td>
                      {r.status === "validated" ? (
                        <Badge tone="success" title={dateTimeFr(r.validatedAt)}>
                          Validé
                        </Badge>
                      ) : (
                        <Badge tone="info">En cours</Badge>
                      )}
                    </td>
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
