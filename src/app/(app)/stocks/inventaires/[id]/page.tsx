import { LienIci, RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OTHER, OtherEstablishment, unlessOtherEstablishment } from "@/components/purchasing/other-establishment";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getInventory } from "@/lib/services/purchasing/stock";
import { Badge, PageHeader } from "@/components/ui/primitives";
import { KeptSendLeft } from "@/components/purchasing/kept-sends";
import { Comptage } from "./comptage";
import { lignesACompter } from "./comptage-donnees";
import { StockCompte } from "./stock-compte";

export const metadata: Metadata = { title: "Inventaire" };
const day = (d: string) => d.split("-").reverse().join("/");

export default async function InventoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ import?: string }>;
}) {
  const s = await requirePage("stock.view");
  const { id } = await params;
  const imported = (await searchParams).import === "1";
  const data = await unlessOtherEstablishment(getInventory(s.ctx, id));
  if (data === OTHER)
    return <OtherEstablishment what="inventaire" back="/stocks/inventaires" backLabel="Mes inventaires" />;
  if (!data) notFound();
  const { inv } = data;
  const draft = inv.status === "draft";
  const canManage = hasPermission(s.ctx, "stock.manage");
  const comptage = draft && canManage ? await lignesACompter(s.ctx, data) : null;
  return (
    <>
      <RestaurantFiche id={inv.establishmentId} />
      <PageHeader
        eyebrow="Inventaire"
        title={`${data.establishmentName} · ${day(inv.countDate)}`}
        description={inv.label ?? undefined}
        actions={
          <div className="flex items-center gap-3">
            {draft ? <Badge tone="warning">Brouillon</Badge> : <Badge tone="success">Validé</Badge>}
            <LienIci href="/stocks/inventaires" className="text-sm text-muted hover:text-fg max-sm:hidden">
              ← Inventaires
            </LienIci>
          </div>
        }
      />
      {!draft && <KeptSendLeft kind="inventaire" id={inv.id} />}
      {comptage ? <Comptage id={inv.id} imported={imported} {...comptage} /> : <StockCompte data={data} />}
    </>
  );
}
