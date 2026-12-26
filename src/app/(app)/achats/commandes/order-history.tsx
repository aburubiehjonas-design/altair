"use client";
/**
 * Historique des commandes groupé par jour (audit vitesse du 21/12). Même rendu qu'avant, mais la page n'envoie que les
 * données de chaque ligne (déjà mises en forme côté serveur) et le HTML ne contient que les 25 premières lignes ;
 * les autres arrivent juste après l'ouverture (useStaged).
 */
import Link from "next/link";
import { Camera, ChevronRight, Clock, Mail } from "lucide-react";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { Badge } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { useStaged } from "@/components/ui/use-staged";

type Tone = "neutral" | "warning" | "info" | "success" | "danger";

export interface OrderRowView {
  id: string;
  status: string;
  supplierId: string;
  supplierName: string;
  logo: number | null;
  sub: string;
  /** « À transmettre » / « E-mail non parti » (téléphone), sinon null. */
  transmit: string | null;
  mailTo: string | null;
  /** Bon de livraison photographié ou joint. */
  photo: boolean;
  when: { kind: "received" | "cancelled" | "planned" | "draft"; text: string; late: boolean };
  badge: { tone: Tone; label: string };
  invoiceMissing: boolean;
  amount: string;
  phoneStatus: string;
}

export function OrderHistory({
  groups,
  toPhoto = false,
}: {
  groups: { day: string; label: string; rows: OrderRowView[] }[];
  /** Onglet « Bons en photo » : la commande s'ouvre sur son bon. */
  toPhoto?: boolean;
}) {
  const total = groups.reduce((a, g) => a + g.rows.length, 0);
  const n = useStaged(total, 25, 100);
  let left = n;
  const shown: typeof groups = [];
  for (const g of groups) {
    if (left <= 0) break;
    shown.push(g.rows.length <= left ? g : { ...g, rows: g.rows.slice(0, left) });
    left -= g.rows.length;
  }
  return (
    <>
      {shown.map((g) => (
        <section key={g.day} aria-label={g.label} data-order-day={g.day}>
          <h2 className="mb-2 text-sm font-semibold text-muted">{g.label}</h2>
          <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
            {g.rows.map((r) => (
              <li key={r.id} className="border-b border-border last:border-0">
                <Link
                  href={`/achats/commandes/${r.id}${toPhoto ? "#bon-de-livraison" : ""}`}
                  className="grid grid-cols-[auto_1fr_auto] items-center gap-3 px-4 py-3.5 hover:bg-surface-2 sm:grid-cols-[auto_minmax(0,1fr)_13rem_7rem_6rem_1rem] touch-manipulation"
                  data-order-row={r.status}
                >
                  <SupplierAvatar id={r.supplierId} name={r.supplierName} logo={r.logo} />
                  <div className="min-w-0">
                    <p className="line-clamp-2 break-words font-semibold">{r.supplierName}</p>
                    <p className="line-clamp-2 text-xs text-muted">
                      {r.sub}
                      {r.mailTo !== null && (
                        <Mail className="ml-1 inline h-3 w-3" aria-label={`envoyée par e-mail à ${r.mailTo}`} />
                      )}
                      {r.photo && <Camera className="ml-1 inline h-3 w-3" aria-label="bon de livraison en photo" />}
                    </p>
                    {/* Le jour attendu manquait au téléphone (C03-257). Une livraison faite porte déjà son état à droite. */}
                    {(r.when.kind === "planned" || r.when.kind === "draft") && (
                      <p
                        className={cn(
                          "text-xs sm:hidden",
                          !r.when.late
                            ? "text-muted"
                            : r.when.kind === "draft"
                              ? "font-semibold text-warning"
                              : "font-semibold text-danger",
                        )}
                        data-order-when
                      >
                        {r.when.text}
                      </p>
                    )}
                    {/* Sur sa propre ligne : à la fin de la précédente, « À transmettre » était coupé sur tous les téléphones. */}
                    {r.transmit && (
                      <p className="text-xs font-semibold text-warning sm:hidden" data-order-transmit>
                        {r.transmit}
                      </p>
                    )}
                  </div>
                  <div className="hidden sm:block">
                    {r.when.kind === "received" ? (
                      <span className="inline-flex rounded-full bg-surface-2 px-2.5 py-1 text-xs font-medium text-muted">
                        {r.when.text}
                      </span>
                    ) : r.when.kind === "cancelled" ? (
                      <span className="text-sm text-muted">—</span>
                    ) : (
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
                          r.when.kind === "draft"
                            ? r.when.late
                              ? "bg-warning/10 text-warning"
                              : "bg-surface-2 text-muted"
                            : r.when.late
                              ? "bg-danger/10 text-danger"
                              : "bg-success/10 text-success",
                        )}
                      >
                        <Clock className="h-3.5 w-3.5" aria-hidden />
                        {r.when.text}
                      </span>
                    )}
                  </div>
                  <div className="hidden sm:block">
                    <Badge tone={r.badge.tone}>{r.badge.label}</Badge>
                    {r.invoiceMissing && <p className="mt-0.5 text-xs text-warning">facture à saisir</p>}
                  </div>
                  <div className="text-right">
                    <p className="num font-semibold">{r.amount}</p>
                    <p className="text-xs text-muted sm:hidden">{r.phoneStatus}</p>
                    {r.amount !== "Vide" && <p className="hidden text-xs text-muted sm:block">HT</p>}
                  </div>
                  <ChevronRight className="hidden h-4 w-4 text-muted sm:block" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
