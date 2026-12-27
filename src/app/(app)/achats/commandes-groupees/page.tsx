import { unpricedShort } from "@/lib/purchasing/unpriced-note";
import type { Metadata } from "next";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, addDays, formatEUR } from "@/lib/finance";
import { GROUP_STATUS, listOrderGroups } from "@/lib/services/purchasing/order-groups";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import {
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
  tableClass,
} from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { createGroupAction } from "./actions";

export const metadata: Metadata = { title: "Commandes groupées" };
const day = (d: string) => d.split("-").reverse().join("/");

export default async function OrderGroupsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const ids = scope.establishments.map((e) => e.id);
  const [groups, suppliers] = await Promise.all([listOrderGroups(s.ctx, ids), listSuppliers(s.ctx)]);
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const today = todayParis();
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Commandes groupées"
        description="Une seule commande chez un fournisseur pour plusieurs restaurants. Chacun a son bon avec ses quantités, et les frais de livraison sont partagés selon les montants. Le fournisseur reçoit un seul e-mail avec la liste et l'adresse de chacun."
        actions={
          <LienIci href="/achats/commandes" className="text-sm text-muted hover:text-fg">
            ← Commandes
          </LienIci>
        }
      />
      {canManage &&
        (scope.establishments.length < 2 ? (
          <Card className="mb-6">
            <EmptyState title="Il faut au moins deux établissements">
              Une commande groupée réunit les besoins de plusieurs établissements.
            </EmptyState>
          </Card>
        ) : !suppliers.length ? null : (
          <Card className="mb-6">
            <CardTitle>Nouvelle commande groupée</CardTitle>
            <ActionForm action={createGroupAction} uneFois submit="Créer et préremplir" pending="Préparation…">
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <Label htmlFor="g-s" required>
                    Fournisseur
                  </Label>
                  <Select id="g-s" name="supplierId" required defaultValue="">
                    <option value="">Choisir un fournisseur…</option>
                    {suppliers.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="g-d" required>
                    Livraison le
                  </Label>
                  <Input id="g-d" name="expectedDate" type="date" defaultValue={addDays(today, 2)} min={today} />
                </div>
                <div>
                  <Label htmlFor="g-c">Commentaire</Label>
                  <Input id="g-c" name="comment" maxLength={1000} />
                </div>
              </div>
              <fieldset>
                <legend className="mb-1 text-sm font-medium">Établissements</legend>
                <div className="flex flex-wrap gap-3">
                  {scope.establishments.map((e) => (
                    <label key={e.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="establishment" value={e.id} defaultChecked className="h-4 w-4" />{" "}
                      {e.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            </ActionForm>
          </Card>
        ))}
      <Card>
        {!groups.length ? (
          <EmptyState title="Aucune commande groupée">
            Vos commandes groupées apparaîtront ici, avec leur avancement.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className={`${tableClass} ${PHONE_CARDS}`}>
              <thead>
                <tr>
                  <th>Commande</th>
                  <th>Fournisseur</th>
                  <th>Livraison</th>
                  <th className="text-right">Établissements</th>
                  <th className="text-right">Total HT</th>
                  <th>Statut</th>
                </tr>
              </thead>
              <tbody>
                {groups.map(({ g, status, supplierName, orders, totalHt, unpriced, empty }) => (
                  <tr key={g.id}>
                    <td>
                      <Link href={`/achats/commandes-groupees/${g.id}`} className="font-medium hover:text-accent">
                        {g.number ?? "Brouillon"}
                      </Link>
                    </td>
                    <td data-label="Fournisseur">{supplierName}</td>
                    <td data-label="Livraison" className="text-xs">
                      {day(g.expectedDate)}
                    </td>
                    <td data-label="Établissements" className="num text-right">
                      {orders}
                    </td>
                    <td data-label="Total HT" className="num text-right">
                      <span className="text-right">
                        {empty ? "Vide" : formatEUR(Money.of(totalHt))}
                        {unpriced > 0 && (
                          <span className="block text-xs font-normal text-warning">{unpricedShort(unpriced)}</span>
                        )}
                      </span>
                    </td>
                    <td data-label="Statut">
                      <Badge tone={status === "sent" ? "warning" : status === "cancelled" ? "danger" : "neutral"}>
                        {GROUP_STATUS[status]}
                      </Badge>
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
