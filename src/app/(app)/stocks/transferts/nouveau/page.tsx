import { requireCentralPurchasingPage } from "@/lib/purchasing/central-guard";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import { requirePage } from "@/lib/auth/session";
import { compatibleUnits } from "@/lib/finance";
import { listItems } from "@/lib/services/purchasing/stock";
import { listEstablishments } from "@/lib/services/account/structure";
import { todayParis } from "@/lib/web/scope";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { TransferForm } from "../transfer-form";

export const metadata: Metadata = { title: "Nouveau transfert" };

export default async function NewTransferPage() {
  // La garde du layout ne suffit pas : Next.js rend la page en parallèle et enverrait ses données avant la redirection.
  await requireCentralPurchasingPage();
  const s = await requirePage("stock.manage");
  const [ests, items] = await Promise.all([listEstablishments(s.ctx), listItems(s.ctx)]);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Stocks"
        title="Nouveau transfert"
        description="La quantité sort du stock de départ et entre dans celui d'arrivée, au même coût. Vous devez avoir accès aux deux établissements."
        actions={
          <LienIci href="/stocks/transferts" className="text-sm text-muted hover:text-fg">
            ← Transferts
          </LienIci>
        }
      />
      <Card>
        <CardTitle>Transfert</CardTitle>
        {ests.length < 2 ? (
          <EmptyState title="Deux établissements accessibles sont nécessaires">
            Un transfert va d&apos;un restaurant à un autre, et votre compte n&apos;en voit qu&apos;un. La direction
            peut vous ouvrir le second dans Réglages › Équipe et accès.
          </EmptyState>
        ) : (
          <TransferForm
            establishments={ests.map((r) => ({ id: r.e.id, name: r.e.name }))}
            items={items.map((i) => ({ id: i.id, name: i.name, unit: i.unit, units: compatibleUnits(i.unit) }))}
            today={todayParis()}
          />
        )}
      </Card>
    </>
  );
}
