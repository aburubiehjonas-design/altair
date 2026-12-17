import type { Metadata } from "next";
import { AutoForm } from "@/components/purchasing/auto-form";
import Link from "next/link";
import { ChevronRight, Clock, Mail, Truck } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { STALE_DAYS, receptionsByDate, type ReceptionState } from "@/lib/services/purchasing/order-catalog";
import { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";
import { Money, formatEUR } from "@/lib/finance";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { EmptyState, Select, buttonClass } from "@/components/ui/primitives";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Réceptions" };

const CHIP: Record<ReceptionState, string> = {
  en_retard: "bg-danger text-white",
  aujourdhui: "bg-warning text-white",
  a_venir: "bg-success text-white",
  recue: "bg-surface-2 text-muted",
};
const SHORT_DAY = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });
const shortDay = (iso: string) => SHORT_DAY.format(new Date(`${iso}T12:00:00Z`));
const chipLabel = (st: ReceptionState, day: string, confirmed: boolean) =>
  st === "recue"
    ? `Reçue le ${shortDay(day)}`
    : st === "en_retard"
      ? `En retard · prévue le ${shortDay(day)}`
      : st === "aujourdhui"
        ? "Prévue aujourd'hui"
        : `${confirmed ? "Confirmée · prévue" : "Prévue"} le ${shortDay(day)}`;
const longDay = (iso: string, today: string) =>
  iso === today
    ? "Aujourd'hui"
    : new Date(`${iso}T12:00:00Z`)
        .toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
        .replace(/^./, (c) => c.toUpperCase());

export default async function ReceptionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const [{ today, days: allDays, stale }, logos] = await Promise.all([
    receptionsByDate(s.ctx, scope.establishmentIds),
    suppliersWithLogo(s.ctx),
  ]);
  const flat = allDays.flatMap((d) => d.orders);
  const waiting = flat.filter((o) => o.state !== "recue");
  const late = waiting.filter((o) => o.state === "en_retard").length;
  const FILTERS = {
    "": () => true,
    a_recevoir: (st: ReceptionState) => st !== "recue",
    aujourdhui: (st: ReceptionState) => st === "aujourdhui",
    en_retard: (st: ReceptionState) => st === "en_retard",
    recue: (st: ReceptionState) => st === "recue",
  } as const;
  const etat = (typeof sp.etat === "string" && sp.etat in FILTERS ? sp.etat : "") as keyof typeof FILTERS;
  const days = allDays
    .map((d) => ({ ...d, orders: d.orders.filter((o) => FILTERS[etat](o.state)) }))
    .filter((d) => d.orders.length);
  const href = (k: string) => {
    const p = new URLSearchParams();
    if (k) p.set("etat", k);
    if (scope.selection !== "all") p.set("e", scope.selection);
    return `/achats/receptions${p.size ? `?${p}` : ""}`;
  };
  return (
    <>
      <ModuleHeader title="Réceptions" addHref="/achats/catalogue" addLabel="Commander">
        {scope.establishments.length > 1 ? (
          <AutoForm className="flex items-center gap-2" label="Établissement">
            <Select
              name="e"
              defaultValue={scope.selection}
              className="h-10 max-w-[9.5rem] truncate text-sm sm:max-w-none"
              aria-label="Établissement"
            >
              <option value="all">Tous</option>
              {scope.establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </AutoForm>
        ) : null}
      </ModuleHeader>
      <StatusTabs
        label="État des réceptions"
        active={etat}
        items={[
          { key: "", label: "Toutes", count: flat.length, href: href("") },
          { key: "a_recevoir", label: "À recevoir", count: waiting.length, href: href("a_recevoir") },
          {
            key: "aujourdhui",
            label: "Prévues aujourd'hui",
            count: flat.filter((o) => o.state === "aujourdhui").length,
            href: href("aujourdhui"),
          },
          { key: "en_retard", label: "En retard", count: late, href: href("en_retard") },
          { key: "recue", label: "Livrées (14 jours)", count: flat.length - waiting.length, href: href("recue") },
        ]}
      />
      {stale > 0 && (
        <p className="mb-4 text-sm text-muted" data-receptions-stale={stale}>
          {stale} commande{stale > 1 ? "s" : ""} en retard de plus de {STALE_DAYS} jours, jamais réceptionnée
          {stale > 1 ? "s" : ""} :{" "}
          <Link
            href="/achats/commandes?statut=a_recevoir"
            className="font-medium text-primary underline-offset-2 hover:underline"
          >
            les voir dans Commandes
          </Link>
          .
        </p>
      )}
      {!days.length ? (
        <EmptyState
          title={etat ? "Rien dans cet onglet" : "Aucune livraison attendue"}
          action={
            <Link href="/achats/catalogue" className={buttonClass("primary", "sm")}>
              Commander
            </Link>
          }
        />
      ) : (
        <>
          <ReceptionTable
            rows={days.flatMap((d) => d.orders.map((o) => ({ o, day: d.day })))}
            logos={logos}
            multi={scope.establishments.length > 1}
          />
          <div className="space-y-6 lg:hidden">
            {days.map((d) => (
              <section key={d.day} aria-label={longDay(d.day, today)} data-reception-day={d.day}>
                <h2 className="mb-3 text-body font-medium text-muted">{longDay(d.day, today)}</h2>
                <ul className="space-y-3">
                  {d.orders.map((o) => (
                    <li key={o.id}>
                      <Link
                        href={`/achats/commandes/${o.id}`}
                        className="flex items-center gap-4 rounded-3xl border border-border bg-surface p-5 shadow-xs hover:border-border-strong touch-manipulation"
                        data-reception={o.state}
                      >
                        <span className="relative shrink-0">
                          <SupplierAvatar
                            id={o.supplierId}
                            name={o.supplierName}
                            logo={logos.get(o.supplierId) ?? null}
                            size="lg"
                          />
                          <span
                            className="absolute -bottom-1.5 -right-1.5 grid h-7 w-7 place-items-center rounded-full border-2 border-surface bg-warning text-white"
                            aria-hidden
                          >
                            <Truck className="h-3.5 w-3.5" />
                          </span>
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-lead font-bold">{o.supplierName}</p>
                          <p className="truncate text-sm text-muted">
                            {[o.number ?? "Sans numéro", scope.establishments.length > 1 ? o.establishmentName : null]
                              .filter(Boolean)
                              .join(" · ")}
                            {o.emailed && <Mail className="ml-1 inline h-3.5 w-3.5" aria-label="envoyée par e-mail" />}
                          </p>
                          <span
                            className={`mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-meta font-semibold ${CHIP[o.state]}`}
                          >
                            <Clock className="h-4 w-4" aria-hidden />
                            {chipLabel(o.state, d.day, o.confirmed)}
                          </span>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="num text-lg font-bold">{formatEUR(Money.of(o.totalHt))}</p>
                          <p className="text-sm text-muted">
                            {o.lines} référence{o.lines > 1 ? "s" : ""}
                          </p>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
    </>
  );
}

const STATUS: Record<ReceptionState, { label: string; cls: string }> = {
  en_retard: { label: "En retard", cls: "bg-danger text-white" },
  aujourdhui: { label: "Aujourd'hui", cls: "bg-warning text-white" },
  a_venir: { label: "En attente", cls: "bg-surface-3 text-fg" },
  recue: { label: "Livrée", cls: "bg-success text-white" },
};

/** Ordinateur : un tableau comme une liste de bons (fournisseur et commande, commandée le, livraison prévue, statut, montant). */
function ReceptionTable({
  rows,
  logos,
  multi,
}: {
  rows: { o: import("@/lib/services/purchasing/order-catalog").ReceptionRow; day: string }[];
  logos: Map<string, number>;
  multi: boolean;
}) {
  return (
    <div
      className="hidden overflow-hidden rounded-3xl border border-border bg-surface shadow-xs lg:block"
      data-reception-table
    >
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs font-semibold uppercase tracking-[0.08em] text-muted">
            <th className="px-5 py-3">Fournisseur et commande</th>
            <th className="px-3 py-3">Commandée le</th>
            <th className="px-3 py-3">Livraison prévue</th>
            <th className="px-3 py-3">Statut</th>
            <th className="px-3 py-3 text-right">Montant HT</th>
            <th className="w-10" />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ o, day }) => (
            <tr
              key={o.id}
              className="group relative border-b border-border last:border-0 hover:bg-surface-2/50"
              data-reception={o.state}
            >
              <td className="px-5 py-4">
                <Link
                  href={`/achats/commandes/${o.id}`}
                  className="flex items-center gap-3 after:absolute after:inset-0"
                >
                  <SupplierAvatar id={o.supplierId} name={o.supplierName} logo={logos.get(o.supplierId) ?? null} />
                  <span className="min-w-0">
                    <span className="block truncate text-body font-bold">{o.supplierName}</span>
                    <span className="block truncate text-xs text-muted">
                      {[
                        o.number ?? "Sans numéro",
                        `${o.lines} référence${o.lines > 1 ? "s" : ""}`,
                        multi ? o.establishmentName : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </Link>
              </td>
              <td className="px-3 py-4 text-muted">{o.orderedOn ? shortDay(o.orderedOn) : "Non datée"}</td>
              <td className="px-3 py-4">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${CHIP[o.state]}`}
                >
                  <Clock className="h-3.5 w-3.5" aria-hidden />
                  {o.state === "recue" ? `Reçue le ${shortDay(day)}` : `Prévue le ${shortDay(o.expectedDate)}`}
                </span>
              </td>
              <td className="px-3 py-4">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS[o.state].cls}`}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
                  {o.confirmed && o.state !== "recue" ? "Confirmée" : STATUS[o.state].label}
                </span>
              </td>
              <td className="num px-3 py-4 text-right">
                <span className="text-base font-bold">{formatEUR(Money.of(o.totalHt))}</span>
                <span className="block text-xs text-muted">HT</span>
              </td>
              <td className="pr-4 text-muted">
                <ChevronRight className="h-5 w-5" aria-hidden />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
