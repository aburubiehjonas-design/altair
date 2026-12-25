import { PhoneTable } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { CHANNEL_LABELS, DATA_STATUS_LABEL, Money, TICKET_FLAG_LABEL, formatEUR } from "@/lib/finance";
import { getTicket } from "@/lib/services/finance/sales-detail";
import { Alert, Badge, Card, CardTitle, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Ticket de caisse" };

const fmtDay = (d: string) => d.split("-").reverse().join("/");
const eur = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));
const rate = (r: string) => `${Money.of(r).mul(100).round().toFixed().replace(/\.00$/, "").replace(".", ",")} %`;

export default async function TicketDetailPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("sales.view");
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const est = one(sp.e),
    day = one(sp.d),
    ref = one(sp.ref).slice(0, 120);
  if (!/^[0-9a-f-]{36}$/i.test(est)) notFound();
  // Ticket d'un établissement non autorisé : page introuvable, comme une fiche inconnue (plus d'erreur serveur).
  const r = await getTicket(s.ctx, est, day, ref).catch((e) => {
    if (e instanceof PermissionDeniedError) notFound();
    throw e;
  });
  if (!r) notFound();
  const t = r.ticket;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Ventes"
        title={`Ticket ${t.ticketRef}`}
        meta={`${fmtDay(t.businessDate)}${t.time ? ` à ${t.time}` : ""}${t.service ? ` · ${t.service}` : ""}${t.table ? ` · table ${t.table}` : ""}. Copie importée en lecture seule : le ticket officiel reste dans la caisse (Cashpad).`}
        actions={
          <Link
            href={`/ventes/tickets?${new URLSearchParams({ e: t.establishmentId, from: t.businessDate, to: t.businessDate })}`}
            className={buttonClass("secondary", "sm")}
          >
            Tickets du jour
          </Link>
        }
      />
      {r.isDemo && (
        <div className="mb-4">
          <Alert tone="demo" title="Ticket de démonstration fictif" />
        </div>
      )}
      {t.flags.filter((f) => f !== "v1").length > 0 && (
        <div className="mb-4">
          <Alert tone="warning" title="À vérifier dans la caisse officielle">
            <ul className="list-disc pl-4">
              {t.flags
                .filter((f) => f !== "v1")
                .map((f) => (
                  <li key={f}>
                    {TICKET_FLAG_LABEL[f]}
                    {f === "payment_gap" && t.paymentGapTtc ? ` (écart ${eur(t.paymentGapTtc)})` : ""}
                  </li>
                ))}
            </ul>
          </Alert>
        </div>
      )}
      {t.flags.includes("v1") && (
        <div className="mb-4">
          <Alert tone="info" title={TICKET_FLAG_LABEL.v1} />
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
        <Card data-section="ticket-lines">
          <CardTitle>Articles</CardTitle>
          <div className="overflow-x-auto">
            <PhoneTable className={tableClass}>
              <thead>
                <tr>
                  <th>Heure</th>
                  <th>Produit</th>
                  <th className="text-right">Qté</th>
                  <th className="text-right">HT</th>
                  <th className="text-right">TVA</th>
                  <th className="text-right">TTC</th>
                  <th className="text-right">Remise</th>
                  <th className="text-right">Offert</th>
                  {r.withServerDetail && <th>Serveur</th>}
                </tr>
              </thead>
              <tbody>
                {t.lines.map((l) => (
                  <tr key={l.id}>
                    <td className="num">{l.soldTime ?? "—"}</td>
                    <td>
                      {l.product ?? l.category ?? "Donnée manquante"}
                      {l.productCode && <span className="ml-1 text-xs text-muted">({l.productCode})</span>}
                      {l.product && l.category && <span className="block text-xs text-muted">{l.category}</span>}
                    </td>
                    <td className="num text-right">
                      {l.quantity ? l.quantity.replace(/\.?0+$/, "").replace(".", ",") : "—"}
                    </td>
                    <td className="num text-right">{eur(l.amountHt)}</td>
                    <td className="num text-right text-xs">
                      {eur(l.vatAmount)} <span className="text-muted">({rate(l.vatRate)})</span>
                    </td>
                    <td className="num text-right">{eur(l.amountTtc)}</td>
                    <td className="num text-right">{l.discountTtc === null ? "—" : eur(l.discountTtc)}</td>
                    <td className="num text-right">{l.compTtc === null ? "—" : eur(l.compTtc)}</td>
                    {r.withServerDetail && <td className="text-xs">{l.serverName ?? "—"}</td>}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td colSpan={3}>Total</td>
                  <td className="num text-right">{eur(t.ht)}</td>
                  <td className="num text-right">{eur(t.vat)}</td>
                  <td className="num text-right">{eur(t.ttc)}</td>
                  <td className="num text-right">{t.discountTtc === null ? "—" : eur(t.discountTtc)}</td>
                  <td className="num text-right">{t.compTtc === null ? "—" : eur(t.compTtc)}</td>
                  {r.withServerDetail && <td />}
                </tr>
              </tfoot>
            </PhoneTable>
          </div>
        </Card>
        <div className="grid content-start gap-6">
          <Card data-section="ticket-payments">
            <CardTitle>Paiements</CardTitle>
            {t.payments.length ? (
              <ul className="space-y-1 text-sm">
                {t.payments.map((p, i) => (
                  <li key={i} className="flex justify-between">
                    <span>{p.method}</span>
                    <span className="num">{eur(p.amountTtc)}</span>
                  </li>
                ))}
              </ul>
            ) : t.lineMethods.length ? (
              <p className="text-sm">
                {t.lineMethods.join(", ")} <span className="text-xs text-muted">(mode porté par les articles)</span>
              </p>
            ) : (
              <p className="text-sm text-muted">Donnée manquante : aucun mode de paiement dans le fichier.</p>
            )}
          </Card>
          <Card>
            <CardTitle>Informations</CardTitle>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-muted">Couverts</dt>
              <dd>{t.covers ?? "Donnée manquante"}</dd>
              <dt className="text-muted">Canal</dt>
              <dd>{t.channel ? (CHANNEL_LABELS[t.channel] ?? t.channel) : "Donnée manquante"}</dd>
              {r.withServerDetail && (
                <>
                  <dt className="text-muted">Serveur(s)</dt>
                  <dd>{t.servers.join(", ") || "Donnée manquante"}</dd>
                </>
              )}
              <dt className="text-muted">Statut</dt>
              <dd>
                <Badge tone="info">{DATA_STATUS_LABEL[t.status]}</Badge>
              </dd>
              <dt className="text-muted">Import</dt>
              <dd className="text-xs">
                {r.batches.map((b) => (
                  <span key={b.id} className="block">
                    {b.fileName} ({b.source === "cashpad" ? "Cashpad" : b.source === "csv_altair_v2" ? "v2" : "v1"},{" "}
                    {b.createdAt.toLocaleString("fr-FR", {
                      timeZone: "Europe/Paris",
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                    )
                  </span>
                ))}
              </dd>
            </dl>
          </Card>
        </div>
      </div>
    </>
  );
}
