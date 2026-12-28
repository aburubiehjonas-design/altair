import { aLieu, deLieu } from "@/lib/format/lieu";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import { unitCount } from "@/lib/format/quantite";
import { requireCentralPurchasingPage } from "@/lib/purchasing/central-guard";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { getTransfer } from "@/lib/services/purchasing/stock-transfers";
import { Money, formatEUR, formatUnitPrice } from "@/lib/finance";
import { Alert, Badge, Card, CardTitle, PageHeader, tableClass } from "@/components/ui/primitives";
import { TransferDates } from "./dates";
import { CancelTransferForm } from "../transfer-form";
import { logged } from "@/lib/fallback";

export const metadata: Metadata = { title: "Transfert de stock" };
const day = (d: string) => d.split("-").reverse().join("/");

export default async function TransferPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ cree?: string }>;
}) {
  // La garde du layout ne suffit pas : Next.js rend la page en parallèle et enverrait ses données avant la redirection.
  await requireCentralPurchasingPage();
  const s = await requirePage("stock.view");
  const { id } = await params;
  const { cree } = await searchParams;
  const t = await getTransfer(s.ctx, id).catch(logged("transferts/[id]", null));
  if (!t) notFound();
  const tr = t.transfer;
  return (
    <>
      <PageHeader
        eyebrow="Transfert de stock"
        title={`${tr.number} · ${t.fromName} → ${t.toName}`}
        description={`Le ${day(tr.transferDate)}${t.authorName ? `, par ${t.authorName}` : ""}. Valeur au coût de sortie ${deLieu(t.fromName)} (estimation de gestion).`}
        actions={
          <LienIci href="/stocks/transferts" className="text-sm text-muted hover:text-fg">
            ← Transferts
          </LienIci>
        }
      />
      {cree && !tr.cancelledAt && (
        <div className="mb-4">
          <Alert
            tone="success"
            title={`Transfert ${tr.number} enregistré : ${formatEUR(Money.of(tr.totalValue))} HT.`}
          />
        </div>
      )}
      {tr.cancelledAt && (
        <div className="mb-4">
          <Alert tone="info" title="Transfert annulé">
            {tr.cancelReason}
          </Alert>
        </div>
      )}
      <TransferDates ctx={s.ctx} transfer={t} to={tr.toEstablishmentId} place={aLieu(t.toName)} />
      <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Card>
          <CardTitle action={tr.cancelledAt ? <Badge>Annulé</Badge> : <Badge tone="success">Fait</Badge>}>
            Produits
          </CardTitle>
          <div className="overflow-x-auto">
            <table className={`${tableClass} ${PHONE_CARDS}`}>
              <thead>
                <tr>
                  <th>Produit</th>
                  <th className="text-right">Quantité</th>
                  <th className="text-right">Coût unitaire HT</th>
                  <th className="text-right">Valeur HT</th>
                </tr>
              </thead>
              <tbody>
                {t.lines.map((l) => (
                  <tr key={l.line.id}>
                    <td>
                      <Link href={`/stocks/produits/${l.line.itemId}`} className="hover:text-accent">
                        {l.name}
                      </Link>
                    </td>
                    <td data-label="Quantité" className="num text-right">
                      {unitCount(l.line.quantity, l.unit)}
                    </td>
                    <td data-label="Coût unitaire HT" className="num text-right">
                      {formatUnitPrice(l.line.unitCost)}
                    </td>
                    <td data-label="Valeur HT" className="num text-right">
                      {formatEUR(Money.of(l.line.value))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-sm">
            Total : <span className="num font-semibold">{formatEUR(Money.of(tr.totalValue))}</span> HT
          </p>
          {tr.comment && <p className="mt-2 text-sm text-muted">Commentaire : {tr.comment}</p>}
        </Card>
        <Card>
          <CardTitle>Annulation</CardTitle>
          {tr.cancelledAt ? (
            <p className="text-sm text-muted">Déjà annulé.</p>
          ) : t.canCancel ? (
            <CancelTransferForm id={tr.id} />
          ) : (
            <p className="text-sm text-muted">
              Seule une personne ayant accès aux deux établissements peut annuler ce transfert.
            </p>
          )}
        </Card>
      </div>
    </>
  );
}
