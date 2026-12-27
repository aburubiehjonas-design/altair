"use client";
/**
 * Listes des réceptions (audit performance extrême, lot 2) : tableau sur ordinateur et cartes sur téléphone, comme avant.
 * Composant client : la page n'envoie qu'une fois les données (déjà mises en forme côté serveur) au lieu de deux arbres
 * complets dans la charge utile React ; le rendu HTML initial reste identique.
 */
import { Ensuite } from "@/components/ui/ensuite";
import Link from "next/link";
import { Check, ChevronRight, Clock, Mail, Truck } from "lucide-react";
import type { ReceptionState } from "@/lib/services/purchasing/order-catalog";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { useStaged } from "@/components/ui/use-staged";

export interface ReceptionView {
  id: string;
  number: string | null;
  supplierId: string;
  supplierName: string;
  establishmentName: string;
  lines: number;
  state: ReceptionState;
  confirmed: boolean;
  emailed: boolean;
  /** Le fournisseur n'a peut-être pas la commande (aucun e-mail parti, non confirmée). */
  toTransmit?: boolean;
  logo: number | null;
  /** Montant HT déjà mis en forme. */
  total: string;
  /** Pastille de la carte téléphone (« Prévue le 3 janvier »…). */
  chip: string;
  /** Colonne « Commandée le ». */
  ordered: string;
  /** Colonne « Livraison prévue ». */
  planned: string;
}

const CHIP: Record<ReceptionState, string> = {
  en_retard: "bg-danger text-white",
  aujourdhui: "bg-warning text-white",
  a_venir: "bg-success text-white",
  recue: "bg-surface-2 text-muted",
};

/** Rond posé sur le fournisseur : une livraison reçue gardait le camion orange des livraisons attendues (C03-193). */
const MARK: Record<ReceptionState, string> = {
  en_retard: "bg-danger",
  aujourdhui: "bg-warning",
  a_venir: "bg-accent",
  recue: "bg-success",
};

export function ReceptionLists({
  days,
  multi,
}: {
  days: { day: string; label: string; orders: ReceptionView[] }[];
  multi: boolean;
}) {
  const rows = days.flatMap((d) => d.orders.map((o) => ({ o, day: d.day })));
  // Audit vitesse 21/12 : 24 bons dans le HTML (les deux mises en page), le reste juste après l'ouverture.
  const n = useStaged(rows.length, 24, 120);
  let left = n;
  const shownDays = [];
  for (const d of days) {
    if (left <= 0) break;
    shownDays.push(d.orders.length <= left ? d : { ...d, orders: d.orders.slice(0, left) });
    left -= d.orders.length;
  }
  return (
    <>
      <ReceptionTable rows={n < rows.length ? rows.slice(0, n) : rows} multi={multi} />
      {/* Cartes jusqu'à 1280 px : sur iPad paysage, le tableau coupait le montant de la livraison (C03-021). */}
      <div className="space-y-6 xl:hidden">
        {shownDays.map((d) => (
          <section key={d.day} aria-label={d.label} data-reception-day={d.day}>
            <h2 className="mb-3 text-body font-medium text-muted">{d.label}</h2>
            <ul className="space-y-3">
              {d.orders.map((o) => (
                <li key={o.id}>
                  <Link
                    href={`/achats/commandes/${o.id}`}
                    className="flex items-start gap-4 rounded-3xl border border-border bg-surface p-4 shadow-xs hover:border-border-strong touch-manipulation sm:items-center sm:p-5"
                    data-reception={o.state}
                  >
                    <span className="relative shrink-0">
                      <SupplierAvatar id={o.supplierId} name={o.supplierName} logo={o.logo} size="lg" />
                      <span
                        className={`absolute -bottom-1.5 -right-1.5 grid h-7 w-7 place-items-center rounded-full border-2 border-surface text-white ${MARK[o.state]}`}
                        data-reception-mark={o.state}
                        aria-hidden
                      >
                        {o.state === "recue" ? <Check className="h-3.5 w-3.5" /> : <Truck className="h-3.5 w-3.5" />}
                      </span>
                    </span>
                    {/* Au téléphone, montant et date sous le nom : à côté, il ne restait que ~100 px au fournisseur. */}
                    <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 break-words text-lead font-bold leading-snug" title={o.supplierName}>
                          {o.supplierName}
                        </p>
                        <p className="truncate text-sm text-muted">
                          {[o.number ?? "Sans numéro", multi ? o.establishmentName : null].filter(Boolean).join(" · ")}
                          {o.emailed && <Mail className="ml-1 inline h-3.5 w-3.5" aria-label="envoyée par e-mail" />}
                        </p>
                        {o.toTransmit && (
                          <p className="text-sm font-semibold text-warning" data-reception-to-transmit>
                            À transmettre au fournisseur
                          </p>
                        )}
                        <span
                          className={`mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-meta font-semibold ${CHIP[o.state]} ${o.state === "recue" ? "max-sm:hidden" : ""}`}
                        >
                          <Clock className="h-4 w-4" aria-hidden />
                          {o.chip}
                        </span>
                      </div>
                      <div className="mt-2 flex shrink-0 items-baseline justify-between gap-3 sm:mt-0 sm:block sm:text-right">
                        <p className="num text-lg font-bold">{o.total}</p>
                        <p className="text-sm text-muted">
                          {/* Le jour de réception est déjà le titre du groupe : au téléphone, « Reçue » suffit. */}
                          {o.state === "recue" && <span className="sm:hidden">Reçue · </span>}
                          {o.lines} référence{o.lines > 1 ? "s" : ""}
                        </p>
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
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
function ReceptionTable({ rows, multi }: { rows: { o: ReceptionView; day: string }[]; multi: boolean }) {
  return (
    <div
      className="hidden overflow-hidden rounded-3xl border border-border bg-surface shadow-xs xl:block"
      data-reception-table
    >
      <Ensuite telephone>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs font-semibold uppercase tracking-[0.08em] text-muted">
              <th className="px-5 py-3">Fournisseur et commande</th>
              <th className="hidden px-3 py-3 xl:table-cell">Commandée le</th>
              <th className="px-3 py-3">Livraison prévue</th>
              <th className="px-3 py-3">Statut</th>
              <th className="px-3 py-3 text-right">Montant HT</th>
              <th className="w-10">
                <span className="sr-only">Ouvrir</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ o }) => (
              <tr
                key={o.id}
                className="group border-b border-border last:border-0 hover:bg-surface-2/50"
                data-reception={o.state}
              >
                {/* La ligne entière ouvre la commande. Le cadre est la cellule, jamais la ligne : Safari ignore ce cadre sur
                  un <tr>, et le lien couvrait alors toute la page (iPad, Mac). Le tableau coupe ce qui dépasse. */}
                <td className="relative w-2/5 max-w-0 px-5 py-4">
                  <Link
                    href={`/achats/commandes/${o.id}`}
                    className="flex items-center gap-3 after:absolute after:inset-y-0 after:left-0 after:w-[200vw]"
                  >
                    <SupplierAvatar id={o.supplierId} name={o.supplierName} logo={o.logo} />
                    <span className="min-w-0">
                      <span className="line-clamp-2 text-body font-bold">{o.supplierName}</span>
                      <span className="line-clamp-2 text-xs text-muted">
                        {[
                          o.number ?? "Sans numéro",
                          `${o.lines} référence${o.lines > 1 ? "s" : ""}`,
                          multi ? o.establishmentName : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      {/* iPad en paysage : pas la place d'une colonne de plus, le nom du fournisseur passe avant. */}
                      <span className="block text-xs text-muted xl:hidden">
                        {o.ordered === "Non datée" ? "Commande non datée" : `Commandée le ${o.ordered}`}
                      </span>
                    </span>
                  </Link>
                </td>
                <td className="hidden px-3 py-4 text-muted xl:table-cell">{o.ordered}</td>
                <td className="px-3 py-4">
                  <span
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ${CHIP[o.state]}`}
                  >
                    <Clock className="h-3.5 w-3.5" aria-hidden />
                    {o.planned}
                  </span>
                </td>
                <td className="px-3 py-4">
                  <span
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS[o.state].cls}`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
                    {o.confirmed && o.state !== "recue" ? "Confirmée" : STATUS[o.state].label}
                  </span>
                  {o.toTransmit && (
                    <span className="mt-1 block text-xs font-semibold text-warning" data-reception-to-transmit>
                      À transmettre au fournisseur
                    </span>
                  )}
                </td>
                <td className="num px-3 py-4 text-right">
                  <span className="text-base font-bold">{o.total}</span>
                  <span className="block text-xs text-muted">HT</span>
                </td>
                <td className="pr-4 text-muted">
                  <ChevronRight className="h-5 w-5" aria-hidden />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Ensuite>
    </div>
  );
}
