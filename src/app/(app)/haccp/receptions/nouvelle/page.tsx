import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { getReceptionControl, receptionChoices } from "@/lib/services/haccp/haccp-livraisons-lecture";
import { RECEPTION_CATEGORIES, RECEPTION_GOODS, type ReceptionGoods } from "@/lib/haccp/rules";
import { Alert, EmptyState, PageHeader } from "@/components/ui/primitives";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { ReceptionForm } from "../reception-form";
import { type ReceptionInitial } from "../reception-form-commun";

export const metadata: Metadata = { title: "Nouvelle réception" };

export default async function NewReceptionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.record");
  const sp = await searchParams;
  const choices = await receptionChoices(s.ctx);
  const canManageSuppliers = hasPermission(s.ctx, "purchases.manage") && moduleVisible("fournisseurs", viewOf(s.org));

  // Correction historisée d'une réception validée : formulaire prérempli, l'original reste visible avec le motif.
  const fix = typeof sp.corrige === "string" ? sp.corrige : null;
  if (fix) {
    let r;
    try {
      r = await getReceptionControl(s.ctx, fix);
    } catch (e) {
      if (e instanceof HaccpError || e instanceof PermissionDeniedError) notFound();
      throw e;
    }
    const c = r.control;
    if (c.cancelledAt)
      return (
        <div className="max-w-2xl">
          <PageHeader eyebrow="ALTAIR HACCP" title="Corriger une réception" />
          <Alert tone="warning" title="Ce contrôle est déjà annulé ou corrigé.">
            <Link className="underline" href={`/haccp/receptions/${c.id}`}>
              Revenir au contrôle
            </Link>
          </Alert>
        </div>
      );
    const goodsTemp = new Map(RECEPTION_GOODS.filter((g) => g.category).map((g) => [g.category as string, g.code]));
    const goods = c.goods as ReceptionGoods[];
    const temps: ReceptionInitial["temps"] = {};
    const extras: ReceptionInitial["extras"] = [];
    for (const l of r.lines) {
      const g = goodsTemp.get(l.category);
      // Lignes « une température par catégorie » de la réception simplifiée, puis les autres en contrôles complémentaires.
      if (
        g &&
        goods.includes(g as ReceptionGoods) &&
        !l.itemId &&
        !(g in temps) &&
        l.label === RECEPTION_CATEGORIES.find((x) => x.code === l.category)?.label
      ) {
        temps[g as "frais"] = l.temperature ?? undefined;
        continue;
      }
      extras.push({
        label: l.label,
        category: l.category,
        temperature: l.temperature,
        dlc: l.dlc,
        lotNumber: l.lotNumber,
        packagingOk: l.packagingOk,
        labelOk: l.labelOk,
        itemId: l.itemId,
        quantity: l.quantity,
        note: l.note,
      });
    }
    const initial: ReceptionInitial = {
      id: c.id,
      supplierId: c.supplierId,
      supplierName: c.supplierName,
      deliveryNote: c.deliveryNote ?? "",
      goods,
      declaredConform: c.declaredConform,
      problem: c.problem ?? "",
      correctiveAction: c.correctiveAction ?? "",
      decision: c.decision,
      comment: c.comment ?? "",
      temps,
      extras,
      jour: todayParis(c.receivedAt),
    };
    return (
      <div className="max-w-xl md:max-w-3xl">
        <PageHeader
          eyebrow="ALTAIR HACCP"
          title="Corriger la réception"
          meta={`${c.supplierName} · ${r.establishmentName}. La version d'origine reste dans l'historique.`}
        />
        <ReceptionForm
          establishmentId={c.establishmentId}
          // Fournisseur archivé depuis : il reste celui de cette livraison (C01-293).
          suppliers={
            c.supplierId && !choices.suppliers.some((x) => x.id === c.supplierId)
              ? [...choices.suppliers, { id: c.supplierId, name: c.supplierName }]
              : choices.suppliers
          }
          otherSuppliers={choices.otherSuppliers}
          categories={RECEPTION_CATEGORIES}
          canManageSuppliers={canManageSuppliers}
          initial={initial}
        />
      </div>
    );
  }

  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  return (
    <div className="max-w-xl md:max-w-3xl">
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Nouvelle réception"
        actions={
          scope.establishments.length > 1 ? (
            <EstablishmentPicker
              action="/haccp/receptions/nouvelle"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
          ) : undefined
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <ReceptionForm
          establishmentId={est.id}
          suppliers={choices.suppliers}
          otherSuppliers={choices.otherSuppliers}
          categories={RECEPTION_CATEGORIES}
          canManageSuppliers={canManageSuppliers}
        />
      )}
    </div>
  );
}
