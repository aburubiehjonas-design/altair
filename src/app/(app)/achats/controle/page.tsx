import type { Metadata } from "next";
import { AutoForm } from "@/components/purchasing/auto-form";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, addDays, formatEUR } from "@/lib/finance";
import { listSuppliers } from "@/lib/services/purchasing/purchases";
import {
  ORDER_CONTROL_LABELS,
  PENDING_CREDIT_DAYS,
  boardTotals,
  orderControlBoard,
  pendingCredits,
  recoveredCredits,
  type OrderControlRow,
  type OrderControlStatus,
} from "@/lib/services/purchasing/order-control";
import { Badge, Card, EmptyState, Input, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { remindCreditAction } from "./actions";

const FLASH: Record<string, { ok: boolean; text: string }> = {
  envoyee: { ok: true, text: "E-mail envoyé au fournisseur." },
  sans_adresse: { ok: false, text: "Pas d'adresse e-mail sur la fiche du fournisseur." },
  sans_boite: { ok: false, text: "Boîte d'envoi non configurée (Réglages)." },
  adresse_invalide: { ok: false, text: "Adresse e-mail du fournisseur invalide." },
  erreur: { ok: false, text: "Envoi impossible, réessayez." },
};

export const metadata: Metadata = { title: "Contrôle des commandes" };

const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const todayParis = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const MISSING = <span className="text-xs text-muted">Donnée manquante</span>;

const tone: Record<OrderControlStatus, "warning" | "info" | "success" | "neutral"> = {
  ecart: "warning",
  avoir: "info",
  traite: "neutral",
  a_completer: "neutral",
  conforme: "success",
};
const TABS: { key: "" | OrderControlStatus; label: string }[] = [
  { key: "", label: "Toutes" },
  { key: "ecart", label: "Écarts à réclamer" },
  { key: "avoir", label: "Avoir demandé" },
  { key: "a_completer", label: "À compléter" },
  { key: "conforme", label: "Conformes" },
  { key: "traite", label: "Traitées" },
];

function DocStatus({ status, gapCount }: { status: "ok" | "ecart" | "a_verifier" | null; gapCount: number }) {
  if (!status) return null;
  return (
    <Badge tone={status === "ok" ? "success" : status === "ecart" ? "warning" : "neutral"}>
      {status === "ok" ? "Conforme" : status === "ecart" ? `${gapCount} écart${gapCount > 1 ? "s" : ""}` : "À vérifier"}
    </Badge>
  );
}

/** Une commande : commande, bon de livraison et facture Pennylane côte à côte (empilés sur téléphone, sans défilement de côté). */
function OrderCard({ r, multi, canManage }: { r: OrderControlRow; multi: boolean; canManage: boolean }) {
  return (
    <li className="rounded-xl border border-border bg-surface p-4" data-order-control={r.status}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href={`/achats/commandes/${r.orderId}`} className="font-semibold text-accent hover:underline">
            {r.supplierName} · {r.orderNumber ?? "commande"}
          </Link>
          <p className="text-xs text-muted">
            Livraison du {day(r.date)}
            {multi ? ` · ${r.establishmentName}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {r.gapHt && !r.gapHt.isZero() && (
            <span
              className="num text-sm font-semibold text-warning"
              title={
                r.gapSource === "facture"
                  ? "Facturé plus cher que dû, d'après la facture Pennylane"
                  : "Livré plus cher que commandé, d'après le bon de livraison"
              }
            >
              +{formatEUR(r.gapHt)} HT
            </span>
          )}
          <Badge tone={tone[r.status]}>{ORDER_CONTROL_LABELS[r.status]}</Badge>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-lg bg-muted/5 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Commande</p>
          <p className="num mt-1 text-sm">Commandé : {formatEUR(r.orderedHt)} HT</p>
          <p className="num text-sm">
            Reçu :{" "}
            {r.receivedHt ? (
              `${formatEUR(r.receivedHt)} HT`
            ) : (
              <span className="text-xs text-muted">réception à valider</span>
            )}
          </p>
        </div>
        <div className="rounded-lg bg-muted/5 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Bon de livraison</p>
          {r.bl.state === "absent" ? (
            <p className="mt-1 text-sm">
              {MISSING}
              <span className="block text-xs text-muted">pas encore photographié</span>
            </p>
          ) : r.bl.state === "echec" ? (
            <p className="mt-1 text-sm text-danger">Illisible, à reprendre en photo</p>
          ) : (
            <div className="mt-1 space-y-1 text-sm">
              <p>{r.bl.number ? `BL n° ${r.bl.number}` : "BL lu"}</p>
              <DocStatus status={r.bl.status} gapCount={r.bl.gapCount} />
              {r.bl.gapHt && !r.bl.gapHt.isZero() && (
                <p className="num text-xs text-warning">livré plus cher : +{formatEUR(r.bl.gapHt)} HT</p>
              )}
            </div>
          )}
        </div>
        <div className="rounded-lg bg-muted/5 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Facture Pennylane</p>
          {r.invoice.state === "non_connecte" ? (
            <p className="mt-1 text-sm">
              {MISSING}
              <span className="block text-xs text-muted">Pennylane non connecté</span>
            </p>
          ) : r.invoice.state === "aucune_facture" ? (
            <p className="mt-1 text-sm">
              {MISSING}
              <span className="block text-xs text-muted">facture pas encore reçue</span>
            </p>
          ) : (
            <div className="mt-1 space-y-1 text-sm">
              <p>
                {r.invoice.number ? `n° ${r.invoice.number}` : "Facture"}
                {r.invoice.date ? ` du ${day(r.invoice.date)}` : ""}
              </p>
              <p className="num">{r.invoice.amountTtc ? `${formatEUR(r.invoice.amountTtc)} TTC` : MISSING}</p>
              {r.invoice.state === "lignes_absentes" ? (
                <p className="text-xs text-muted">détail des lignes absent</p>
              ) : r.orderStatus !== "received" ? (
                <p className="text-xs text-muted">comparée après la réception</p>
              ) : (
                <DocStatus status={r.invoice.status} gapCount={r.invoice.gapCount} />
              )}
              {r.invoice.gapHt && !r.invoice.gapHt.isZero() && (
                <p className="num text-xs text-warning">facturé en trop : +{formatEUR(r.invoice.gapHt)} HT</p>
              )}
            </div>
          )}
        </div>
      </div>
      {(!r.credits.requestedHt.isZero() || r.status === "ecart") && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>
            {!r.credits.requestedHt.isZero() && (
              <>
                Avoir demandé {formatEUR(r.credits.requestedHt)} HT
                {!r.credits.creditedHt.isZero() ? ` · obtenu ${formatEUR(r.credits.creditedHt)} HT` : ""}.{" "}
              </>
            )}
          </span>
          {r.status === "ecart" &&
            canManage &&
            (r.orderStatus === "received" ? (
              <Link href={`/achats/avoirs/nouvelle?commande=${r.orderId}`} className={buttonClass("primary", "sm")}>
                Demander l&apos;avoir
              </Link>
            ) : (
              <Link href={`/achats/commandes/${r.orderId}`} className={buttonClass("secondary", "sm")}>
                Valider la réception
              </Link>
            ))}
        </div>
      )}
    </li>
  );
}

export default async function OrderControlPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const asOf = todayParis();
  // Par défaut : les 30 derniers jours (une facture arrive souvent après la fin du mois).
  const period = scope.defaulted ? { from: addDays(asOf, -30), to: asOf } : scope.period;
  const supplierId =
    typeof sp.fournisseur === "string" && /^[0-9a-f-]{36}$/i.test(sp.fournisseur) ? sp.fournisseur : "";
  const statut = (typeof sp.statut === "string" ? sp.statut : "") as "" | OrderControlStatus;
  const [{ rows, truncated }, pending, recovered, suppliers] = await Promise.all([
    orderControlBoard(s.ctx, scope.establishmentIds, period, { supplierId: supplierId || undefined }),
    pendingCredits(s.ctx, scope.establishmentIds, asOf),
    recoveredCredits(s.ctx, scope.establishmentIds, period),
    listSuppliers(s.ctx, { includeArchived: true }),
  ]);
  const totals = boardTotals(rows);
  const flash = typeof sp.relance === "string" ? (FLASH[sp.relance] ?? null) : null;
  const shown = statut ? rows.filter((r) => r.status === statut) : rows;
  const multi = scope.establishments.length > 1;
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const pendingTotal = Money.sum(pending.map((p) => p.totalHt));
  const link = (k: string) => {
    const q = new URLSearchParams();
    if (!scope.defaulted) {
      q.set("from", period.from);
      q.set("to", period.to);
    }
    if (scope.selection !== "all" && sp.e) q.set("e", scope.selection);
    if (supplierId) q.set("fournisseur", supplierId);
    if (k) q.set("statut", k);
    const qs = q.toString();
    return `/achats/controle${qs ? `?${qs}` : ""}`;
  };
  const kpi = "num mt-2.5 text-h2 font-bold leading-none tracking-[-0.035em]";
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Contrôle des commandes"
        description="Commande, bon de livraison et facture Pennylane côte à côte."
      />
      {flash && (
        <p
          className={`mb-4 rounded-lg px-3 py-2 text-sm ${flash.ok ? "bg-success/10 text-success" : "bg-warning/10 text-warning"}`}
          role="status"
        >
          {flash.text}
        </p>
      )}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-meta font-medium text-muted">À récupérer</p>
          <p className={`${kpi} ${totals.toRecover.isZero() ? "text-fg" : "text-warning"}`}>
            {formatEUR(totals.toRecover)}
          </p>
          <p className="mt-2 text-xs text-muted">
            HT · {totals.counts.ecart} commande{totals.counts.ecart > 1 ? "s" : ""}
          </p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Avoirs en attente &gt; {PENDING_CREDIT_DAYS} jours</p>
          <p className={`${kpi} ${pending.length ? "text-warning" : "text-fg"}`}>{formatEUR(pendingTotal)}</p>
          <p className="mt-2 text-xs text-muted">HT · {pending.length} à relancer</p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Argent récupéré</p>
          <p className={`${kpi} text-success`}>{formatEUR(recovered.total)}</p>
          <p className="mt-2 text-xs text-muted">
            HT · {recovered.count} avoir{recovered.count > 1 ? "s" : ""}
          </p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Commandes conformes</p>
          <p className={`${kpi} text-fg`}>
            {totals.counts.conforme} / {rows.length}
          </p>
          <p className="mt-2 text-xs text-muted">{totals.counts.a_completer} à compléter</p>
        </Card>
      </div>

      {pending.length > 0 && (
        <Card className="mb-6">
          <h2 className="mb-3 text-body font-semibold">Avoirs à relancer</h2>
          <ul className="divide-y divide-border">
            {pending.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                data-pending-credit
              >
                <span>
                  <Link href={`/achats/avoirs/${p.id}`} className="font-medium text-accent hover:underline">
                    {p.number}
                  </Link>{" "}
                  · {p.supplierName}
                  {p.orderNumber ? ` · commande ${p.orderNumber}` : ""}
                  {multi ? ` · ${p.establishmentName}` : ""}
                </span>
                <span className="flex items-center gap-3">
                  <span className="num">{formatEUR(p.totalHt)} HT</span>
                  <span className="text-xs text-warning">
                    {p.days} j{p.reminders ? ` · ${p.reminders} relance${p.reminders > 1 ? "s" : ""}` : ""}
                  </span>
                  {canManage && (
                    <form action={remindCreditAction}>
                      <input type="hidden" name="id" value={p.id} />
                      <input type="hidden" name="back" value={link(statut)} />
                      <button className={buttonClass(p.status === "open" ? "primary" : "secondary", "sm")}>
                        {p.status === "open" ? "Envoyer" : "Relancer"}
                      </button>
                    </form>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <AutoForm className="mb-4 flex flex-wrap items-end gap-2" label="Filtrer les commandes">
          {multi && (
            <div>
              <label htmlFor="c-e" className="mb-1.5 block text-meta font-medium text-fg/90">
                Établissement
              </label>
              <Select id="c-e" name="e" defaultValue={scope.selection} className="h-9 text-meta">
                <option value="all">Tous</option>
                {scope.establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div>
            <label htmlFor="c-f" className="mb-1.5 block text-meta font-medium text-fg/90">
              Fournisseur
            </label>
            <Select id="c-f" name="fournisseur" defaultValue={supplierId} className="h-9 text-meta">
              <option value="">Tous les fournisseurs</option>
              {suppliers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="c-from" className="mb-1.5 block text-meta font-medium text-fg/90">
              Livrées du
            </label>
            <Input id="c-from" type="date" name="from" defaultValue={period.from} className="h-9 text-meta" />
          </div>
          <div>
            <label htmlFor="c-to" className="mb-1.5 block text-meta font-medium text-fg/90">
              au
            </label>
            <Input id="c-to" type="date" name="to" defaultValue={period.to} className="h-9 text-meta" />
          </div>
          {statut && <input type="hidden" name="statut" value={statut} />}
          <button className={buttonClass("secondary", "sm") + " h-9"}>Afficher</button>
        </AutoForm>
        {scope.error && <p className="mb-3 text-sm text-danger">{scope.error}</p>}
        <nav className="mb-4 flex flex-wrap gap-1.5" aria-label="Statut du contrôle">
          {TABS.map((t) => {
            const n = t.key ? totals.counts[t.key] : rows.length;
            return (
              <Link
                key={t.key || "all"}
                href={link(t.key)}
                aria-current={statut === t.key ? "page" : undefined}
                className={`rounded-full border px-3 py-1 text-meta ${statut === t.key ? "border-accent bg-accent/10 font-semibold text-accent" : "border-border text-fg/80 hover:bg-muted/10"}`}
              >
                {t.label} <span className="num text-muted">{n}</span>
              </Link>
            );
          })}
        </nav>
        {truncated && (
          <p className="mb-3 text-xs text-warning">
            Plus de 300 commandes sur la période : seules les 300 plus récentes sont contrôlées. Resserrez les dates.
          </p>
        )}
        {!shown.length ? (
          <EmptyState title={rows.length ? "Rien dans cet onglet" : "Aucune livraison sur la période"} />
        ) : (
          <ul className="space-y-3">
            {shown.map((r) => (
              <OrderCard key={r.orderId} r={r} multi={multi} canManage={canManage} />
            ))}
          </ul>
        )}
        <p className="mt-4 text-xs text-muted">
          Écart = payé en trop, ligne par ligne (facture Pennylane, sinon bon de livraison).
        </p>
      </Card>
    </>
  );
}
