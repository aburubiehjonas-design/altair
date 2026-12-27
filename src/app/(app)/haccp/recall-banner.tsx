import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import type { OpenRecallAlert } from "@/lib/services/haccp/product-recalls";
import { cn } from "@/components/ui/cn";
import type { OpenSanitaryAlert } from "@/lib/services/haccp/haccp-alerts";
import { pluriel } from "@/lib/format/pluriel";
import { regrouperRappels } from "@/lib/haccp/rappels-bandeau";
import { dateFr } from "@/lib/format/premier-du-mois";

const day = (d: Date) => dateFr({ timeZone: "Europe/Paris", day: "numeric", month: "short" }).format(new Date(d));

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
  const produits = regrouperRappels(alerts);
  const sure = produits.filter((a) => a.strength !== "a_verifier").length;
  const reste = produits.slice(3);
  const resteSur = reste.filter((a) => a.strength !== "a_verifier").length;
  const title = sure
    ? `${sure > 1 ? `${sure} produits rappelés` : "Produit rappelé"} : ne pas servir`
    : `${produits.length > 1 ? `${produits.length} produits` : "Produit"} à vérifier`;
  return (
    <section
      role="alert"
      aria-label="Rappels de produits à traiter"
      data-recall-banner
      className={cn(
        "rounded-2xl border-2 p-4 shadow-xs",
        sure ? "border-danger bg-danger/8" : "border-warning bg-warning/10",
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
            {produits.slice(0, 3).map((a) => (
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
                <span className="ml-2 text-xs text-muted">
                  {a.rappels > 1 ? `${a.rappels} rappels, le dernier du` : "rappel du"} {day(a.publishedAt)}
                </span>
              </li>
            ))}
            {reste.length > 0 && (
              <li className="text-xs text-muted">
                et{" "}
                {[
                  resteSur > 0 && `${pluriel(resteSur, "autre")} à ne pas servir`,
                  reste.length > resteSur && `${pluriel(reste.length - resteSur, "autre")} à vérifier`,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </li>
            )}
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

/**
 * Alertes déclarées par l'équipe (appli HACCP, tour 33) : lot rappelé par un fournisseur, suspicion d'intoxication. Rouge
 * tant que l'écart est ouvert, pour que l'équipe suivante sache quoi ne pas servir et quoi ne pas jeter.
 */
export function SanitaryAlertBanner({
  alerts,
  query,
  large,
}: {
  alerts: readonly OpenSanitaryAlert[];
  query: string;
  large?: boolean;
}) {
  const lots = alerts.filter((a) => a.kind === "rappel_fournisseur"),
    tiac = alerts.filter((a) => a.kind === "tiac");
  const blocs = [
    { liste: lots, titre: `${lots.length > 1 ? "Lots rappelés" : "Lot rappelé"} : ne pas utiliser, ne pas servir` },
    { liste: tiac, titre: "Suspicion d'intoxication : ne rien jeter, garder au froid" },
  ].filter((b) => b.liste.length);
  if (!blocs.length) return null;
  return (
    <section
      role="alert"
      aria-label="Alertes sanitaires en cours"
      data-sanitary-banner
      className="rounded-2xl border-2 border-danger bg-danger/8 p-4 shadow-xs"
    >
      <div className="flex items-start gap-3">
        <ShieldAlert className={cn("shrink-0 text-danger", large ? "h-8 w-8" : "h-6 w-6")} aria-hidden />
        <div className="min-w-0 flex-1 space-y-3">
          {blocs.map((b) => (
            <div key={b.titre}>
              <p className={cn("font-bold text-fg", large ? "text-lg" : "text-body")}>{b.titre}</p>
              <ul className="mt-1 space-y-0.5 text-sm text-fg">
                {b.liste.slice(0, 5).map((a) => (
                  <li key={a.actionId} className="break-words">
                    <span className="font-semibold">{a.subject}</span>
                    <span className="ml-2 text-xs text-muted">signalé le {day(a.detectedAt)}</span>
                  </li>
                ))}
                {b.liste.length > 5 && (
                  <li className="text-xs text-muted">et {pluriel(b.liste.length - 5, "autre")}</li>
                )}
              </ul>
            </div>
          ))}
          <Link
            href={`/haccp/actions-correctives${query}`}
            className={cn(
              "inline-flex items-center rounded-btn bg-danger px-4 font-semibold text-white shadow-xs touch-manipulation hover:bg-danger/90",
              large ? "h-12 text-base" : "h-11 text-sm",
            )}
          >
            Voir quoi faire
          </Link>
        </div>
      </div>
    </section>
  );
}
