import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Mail } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { receptionsByDate, type ReceptionState } from "@/lib/services/order-catalog";
import { suppliersWithLogo } from "@/lib/services/supplier-directory";
import { Money, formatEUR } from "@/lib/finance";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { Badge, EmptyState, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Réceptions" };

const STATE: Record<ReceptionState, { label: string; tone: "danger" | "warning" | "info" | "success" }> = {
  en_retard: { label: "En retard", tone: "danger" }, aujourdhui: { label: "Prévue aujourd'hui", tone: "warning" },
  a_venir: { label: "À recevoir", tone: "info" }, recue: { label: "Reçue", tone: "success" },
};
const longDay = (iso: string, today: string) => iso === today ? "Aujourd'hui" : new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).replace(/^./, (c) => c.toUpperCase());

export default async function ReceptionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const [{ today, days: allDays }, logos] = await Promise.all([receptionsByDate(s.ctx, scope.establishmentIds), suppliersWithLogo(s.ctx)]);
  const flat = allDays.flatMap((d) => d.orders);
  const waiting = flat.filter((o) => o.state !== "recue");
  const late = waiting.filter((o) => o.state === "en_retard").length;
  const FILTERS = { "": () => true, a_recevoir: (st: ReceptionState) => st !== "recue", aujourdhui: (st: ReceptionState) => st === "aujourdhui", en_retard: (st: ReceptionState) => st === "en_retard", recue: (st: ReceptionState) => st === "recue" } as const;
  const etat = (typeof sp.etat === "string" && sp.etat in FILTERS ? sp.etat : "") as keyof typeof FILTERS;
  const days = allDays.map((d) => ({ ...d, orders: d.orders.filter((o) => FILTERS[etat](o.state)) })).filter((d) => d.orders.length);
  const href = (k: string) => { const p = new URLSearchParams(); if (k) p.set("etat", k); if (scope.selection !== "all") p.set("e", scope.selection); return `/achats/receptions${p.size ? `?${p}` : ""}`; };
  return (
    <>
      <PageHeader eyebrow="ALTAIR Achats" title="Réceptions"
        description="Les commandes envoyées attendent ici leur livraison, jour par jour. Touchez une commande pour la réceptionner : le stock se met à jour."
        actions={scope.establishments.length > 1 ? (
          <form method="get" className="flex items-center gap-2"><Select name="e" defaultValue={scope.selection} className="h-9 text-[13px]" aria-label="Établissement"><option value="all">Tous</option>{scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select><button className={buttonClass("secondary", "sm") + " h-9"}>Afficher</button></form>
        ) : undefined} />
      <StatusTabs label="État des réceptions" active={etat} items={[
        { key: "", label: "Toutes", count: flat.length, href: href("") },
        { key: "a_recevoir", label: "À recevoir", count: waiting.length, href: href("a_recevoir") },
        { key: "aujourdhui", label: "Prévues aujourd'hui", count: flat.filter((o) => o.state === "aujourdhui").length, href: href("aujourdhui") },
        { key: "en_retard", label: "En retard", count: late, href: href("en_retard") },
        { key: "recue", label: "Livrées (14 jours)", count: flat.length - waiting.length, href: href("recue") },
      ]} />
      {!days.length ? <EmptyState title={etat ? "Rien dans cet onglet" : "Aucune livraison attendue"} action={<Link href="/achats/catalogue" className={buttonClass("primary", "sm")}>Commander</Link>} /> : (
        <div className="space-y-6">
          {days.map((d) => (
            <section key={d.day} aria-label={longDay(d.day, today)} data-reception-day={d.day}>
              <h2 className="mb-2 text-sm font-semibold text-muted">{longDay(d.day, today)}</h2>
              <ul className="space-y-2">
                {d.orders.map((o) => (
                  <li key={o.id}>
                    <Link href={`/achats/commandes/${o.id}`} className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3.5 shadow-xs hover:border-border-strong touch-manipulation" data-reception={o.state}>
                      <SupplierAvatar id={o.supplierId} name={o.supplierName} logo={logos.get(o.supplierId) ?? null} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold">{o.supplierName}</p>
                        <p className="truncate text-xs text-muted">{[o.number, `${o.lines} produit${o.lines > 1 ? "s" : ""}`, scope.establishments.length > 1 ? o.establishmentName : null].filter(Boolean).join(" · ")}
                          {o.emailed && <Mail className="ml-1 inline h-3 w-3" aria-label="envoyée par e-mail" />}</p>
                      </div>
                      <div className="text-right">
                        <p className="num text-sm font-semibold">{formatEUR(Money.of(o.totalHt))}</p>
                        <Badge tone={STATE[o.state].tone}>{o.state === "a_venir" && o.confirmed ? "Confirmée" : STATE[o.state].label}</Badge>
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
