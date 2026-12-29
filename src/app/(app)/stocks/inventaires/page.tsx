import { LienIci } from "@/components/ui/lien-ici";
import { Ensuite } from "@/components/ui/ensuite";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { consumptionBetween } from "@/lib/services/purchasing/stock-consommation";
import { listInventories, listItems } from "@/lib/services/purchasing/stock";
import { ModalButton } from "@/components/ui/modal-button";
import { valuationLabel } from "@/lib/finance";
import { serviceDay } from "@/lib/team/clock";
import { todayParis } from "@/lib/web/scope";
import { Card, CardTitle, EmptyState, buttonClass } from "@/components/ui/primitives";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { FirstProducts } from "@/components/purchasing/first-products";
import { loadScope } from "../../scope-data";
import { NewInventoryForm, ValuationForm } from "../forms";
import { getValuationMethod } from "@/lib/services/purchasing/valuation";
import { raisonLisible } from "@/lib/errors";
import { inventoryPair } from "@/lib/purchasing/inventory-pair";

import { jourInventaires } from "./cartes";
import { ConsommationReelle } from "./consommation";

export const metadata: Metadata = { title: "Inventaires" };
function byDay<T extends { inv: { countDate: string } }>(list: T[]): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const x of list) m.set(x.inv.countDate, [...(m.get(x.inv.countDate) ?? []), x]);
  return [...m];
}

export default async function StocksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("stock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const [inventories, products] = await Promise.all([listInventories(s.ctx, scope.establishmentIds), listItems(s.ctx)]);
  const totalItems = products.length;
  const validated = inventories.filter((i) => i.inv.status === "validated");
  const canManage = hasPermission(s.ctx, "stock.manage");
  const etat = sp.etat === "brouillons" || sp.etat === "termines" ? sp.etat : "";
  const shown = inventories.filter((i) => etat === "" || (etat === "termines") === (i.inv.status === "validated"));
  const tabHref = (k: string) => {
    const p = new URLSearchParams();
    if (k) p.set("etat", k);
    if (scope.selection !== "all") p.set("e", scope.selection);
    return `/stocks/inventaires${p.size ? `?${p}` : ""}`;
  };
  const canSetMethod = hasPermission(s.ctx, "structure.manage") && (await coversAllEstablishments(s.ctx));
  const method = await getValuationMethod(s.ctx);
  const { opening: a, closing: b } = inventoryPair(
    validated.map((i) => i.inv),
    {
      opening: typeof sp.debut === "string" ? sp.debut : undefined,
      closing: typeof sp.fin === "string" ? sp.fin : undefined,
    },
  );
  let calc: Awaited<ReturnType<typeof consumptionBetween>> | null = null;
  let calcError: string | null = null;
  if (a && a === b)
    calcError = "Choisissez deux inventaires différents : la consommation se calcule de l'un à l'autre.";
  else if (a && b) {
    try {
      calc = await consumptionBetween(s.ctx, a, b);
    } catch (e) {
      calcError = raisonLisible(e, "Calcul impossible pour le moment : rechargez la page.");
    }
  }
  const jours = byDay(shown);
  const jour = jourInventaires(totalItems);
  return (
    <>
      <ModuleHeader title="Inventaires" back={hasPermission(s.ctx, "purchases.view") ? undefined : null}>
        {scope.establishments.length > 0 && (
          <Link
            href={`/stocks/inventaires/express${scope.selection !== "all" ? `?e=${scope.selection}` : ""}`}
            className={buttonClass("secondary")}
            data-express-link
          >
            Inventaire express
          </Link>
        )}
        {canManage && scope.establishments.length > 0 && (
          <ModalButton label="Nouvel inventaire" title="Nouvel inventaire" id="nouvel-inventaire">
            <NewInventoryForm
              establishments={scope.establishments}
              defaults={{
                establishmentId: scope.selection === "all" ? scope.establishments[0]!.id : scope.selection,
                // Compté après la fermeture, à 0 h 30 : c'est le stock de fin de la journée qui finit (C11-173).
                countDate: serviceDay(new Date()),
                latest: todayParis(),
              }}
              drafts={inventories
                .filter((i) => i.inv.status === "draft")
                .map(({ inv }) => ({
                  id: inv.id,
                  establishmentId: inv.establishmentId,
                  countDate: inv.countDate,
                }))}
            />
            <p className="mt-4 border-t border-border pt-4 text-sm">
              Vous avez déjà compté sur papier ou dans un tableur ?{" "}
              <LienIci href="/stocks/inventaires/importer" className="font-medium text-accent hover:underline">
                Importer un inventaire (Excel, CSV, PDF)
              </LienIci>
            </p>
          </ModalButton>
        )}
      </ModuleHeader>
      <StatusTabs
        label="État des inventaires"
        active={etat}
        items={[
          { key: "", label: "Tous", count: inventories.length, href: tabHref("") },
          {
            key: "brouillons",
            label: "Brouillons",
            count: inventories.length - validated.length,
            href: tabHref("brouillons"),
          },
          { key: "termines", label: "Terminés", count: validated.length, href: tabHref("termines") },
        ]}
      />
      <section className="mb-8" aria-label="Inventaires" data-inventory-cards>
        {!shown.length ? (
          <EmptyState
            title={etat ? "Rien dans cet onglet" : "Aucun inventaire"}
            action={
              // Compte neuf : sans produit, un inventaire commencé s'ouvrait sur une feuille vide (tour 98).
              !etat && !totalItems && canManage ? <FirstProducts center /> : undefined
            }
          >
            {!etat &&
              (totalItems
                ? "Tous vos produits sont proposés au comptage."
                : "Il faut d'abord des produits à compter : importez les prix d'un fournisseur ou créez vos produits un par un.")}
          </EmptyState>
        ) : (
          <div className="space-y-6">
            {jours.slice(0, 3).map(jour)}
            {jours.length > 3 && <Ensuite telephone>{jours.slice(3).map(jour)}</Ensuite>}
          </div>
        )}
      </section>
      <Ensuite telephone>
        <div className="grid gap-6">
          <ConsommationReelle selection={scope.selection} {...{ validated, a, b, calc, calcError }} />
        </div>
        <Card className="mt-6">
          <CardTitle hint="Estimation de gestion, pas une écriture comptable">
            Méthode de valorisation du stock
          </CardTitle>
          {canSetMethod ? (
            <ValuationForm current={method} />
          ) : (
            <p className="text-sm">
              Méthode actuelle : <strong>{valuationLabel(method)}</strong>. Seul le dirigeant peut la changer.
            </p>
          )}
          <p className="mt-3 text-xs text-muted">
            S&apos;applique à la valeur du stock en continu et aux prochains inventaires validés. Les fiches techniques
            restent calculées au dernier prix d&apos;achat, pour suivre les prix du jour.
          </p>
        </Card>
      </Ensuite>
    </>
  );
}
