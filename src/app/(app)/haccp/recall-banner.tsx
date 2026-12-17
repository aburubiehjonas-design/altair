import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import type { OpenRecallAlert } from "@/lib/services/haccp/product-recalls";
import { cn } from "@/components/ui/cn";
import { pluriel } from "@/lib/format/pluriel";

const day = (d: Date) =>
  new Date(d).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "short" });

/**
 * Bandeau rouge « Produit rappelé » (v0.385) en haut de l'accueil HACCP et de la tablette : visible par toute l'équipe
 * tant que le rappel n'est pas traité. Une consigne simple, un bouton vers la page Rappels produits.
 */
export function RecallBanner({
  alerts,
  query,
  large,
}: {
  alerts: readonly OpenRecallAlert[];
  query: string;
  large?: boolean;
}) {
  if (!alerts.length) return null;
  const sure = alerts.filter((a) => a.strength !== "a_verifier").length;
  const title = sure
    ? `${sure > 1 ? `${sure} produits rappelés` : "Produit rappelé"} : ne pas servir`
    : `${alerts.length > 1 ? `${alerts.length} rappels` : "Rappel"} à vérifier`;
  return (
    <section
      role="alert"
      aria-label="Rappels de produits à traiter"
      data-recall-banner
      className={cn(
        "rounded-2xl border-2 p-4 shadow-xs",
        sure ? "border-danger bg-danger/[0.08]" : "border-warning bg-warning/[0.10]",
      )}
    >
      <div className="flex items-start gap-3">
        <ShieldAlert
          className={cn("shrink-0", large ? "h-8 w-8" : "h-6 w-6", sure ? "text-danger" : "text-warning")}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <p className={cn("font-bold text-fg", large ? "text-lg" : "text-body")}>{title}</p>
          <ul className="mt-1 space-y-0.5 text-sm text-fg">
            {alerts.slice(0, 3).map((a) => (
              <li key={a.actionId}>
                <span className="font-semibold">{a.label}</span>
                {a.brand ? ` · ${a.brand}` : ""}
                <span
                  className={cn(
                    "ml-2 text-xs font-semibold",
                    a.strength === "a_verifier" ? "text-warning" : "text-danger",
                  )}
                >
                  {a.strength === "a_verifier"
                    ? "à vérifier"
                    : a.strength === "probable"
                      ? "probablement concerné"
                      : "concerné"}
                </span>
                <span className="ml-2 text-xs text-muted">rappel du {day(a.publishedAt)}</span>
              </li>
            ))}
            {alerts.length > 3 && <li className="text-xs text-muted">et {pluriel(alerts.length - 3, "autre")}</li>}
          </ul>
          <Link
            href={`/haccp/rappels${query}`}
            className={cn(
              "mt-3 inline-flex items-center rounded-btn px-4 font-semibold shadow-xs touch-manipulation",
              large ? "h-12 text-base" : "h-11 text-sm",
              sure
                ? "bg-danger text-white hover:bg-danger/90"
                : "border border-warning bg-surface text-fg hover:bg-surface-2",
            )}
          >
            Traiter
          </Link>
        </div>
      </div>
    </section>
  );
}
