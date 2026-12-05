import type { Metadata } from "next";
import Link from "next/link";
import { Clock, Mail, Truck } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { receptionsByDate, type ReceptionState } from "@/lib/services/order-catalog";
import { suppliersWithLogo } from "@/lib/services/supplier-directory";
import { Money, formatEUR } from "@/lib/finance";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { EmptyState, Select, buttonClass } from "@/components/ui/primitives";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Réceptions" };

const CHIP: Record<ReceptionState, string> = {
  en_retard: "bg-danger/10 text-danger", aujourdhui: "bg-warning/15 text-warning", a_venir: "bg-success/12 text-success", recue: "bg-surface-2 text-muted",
};
const shortDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });
const chipLabel = (st: ReceptionState, day: string, confirmed: boolean) =>
  st === "recue" ? `Reçue le ${shortDay(day)}` : st === "en_retard" ? `En retard · prévue le ${shortDay(day)}` : st === "aujourdhui" ? "Prévue aujourd'hui" : `${confirmed ? "Confirmée · prévue" : "Prévue"} le ${shortDay(day)}`;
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
      <ModuleHeader title="Réceptions" addHref="/achats/catalogue" addLabel="Commander">{scope.establishments.length > 1 ? (
          <form method="get" className="flex items-center gap-2"><Select name="e" defaultValue={scope.selection} className="h-9 text-[13px]" aria-label="Établissement"><option value="all">Tous</option>{scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select><button className={buttonClass("secondary", "sm") + " h-9"}>Afficher</button></form>
        ) : null}</ModuleHeader>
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
              <h2 className="mb-3 text-[15px] font-medium text-muted">{longDay(d.day, today)}</h2>
              <ul className="space-y-3">
                {d.orders.map((o) => (
                  <li key={o.id}>
                    <Link href={`/achats/commandes/${o.id}`} className="flex items-center gap-4 rounded-3xl border border-border bg-surface p-5 shadow-xs hover:border-border-strong touch-manipulation" data-reception={o.state}>
                      <span className="relative shrink-0">
                        <SupplierAvatar id={o.supplierId} name={o.supplierName} logo={logos.get(o.supplierId) ?? null} size="lg" />
                        <span className="absolute -bottom-1.5 -right-1.5 grid h-7 w-7 place-items-center rounded-full border-2 border-surface bg-warning text-white" aria-hidden><Truck className="h-3.5 w-3.5" /></span>
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[17px] font-bold">{o.supplierName}</p>
                        <p className="truncate text-sm text-muted">{[o.number ?? "Sans numéro", scope.establishments.length > 1 ? o.establishmentName : null].filter(Boolean).join(" · ")}
                          {o.emailed && <Mail className="ml-1 inline h-3.5 w-3.5" aria-label="envoyée par e-mail" />}</p>
                        <span className={`mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold ${CHIP[o.state]}`}><Clock className="h-4 w-4" aria-hidden />{chipLabel(o.state, d.day, o.confirmed)}</span>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="num text-lg font-bold">{formatEUR(Money.of(o.totalHt))}</p>
                        <p className="text-sm text-muted">{o.lines} référence{o.lines > 1 ? "s" : ""}</p>
                      </div>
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
