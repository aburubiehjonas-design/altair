import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import type { OpenRecallAlert } from "@/lib/services/product-recalls";
import { cn } from "@/components/ui/cn";

const day = (d: Date) => new Date(d).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "short" });

/**
 * Bandeau rouge « Produit rappelé » (v0.384) en haut de l'accueil HACCP et de la tablette : visible par toute l'équipe
 * tant que le rappel n'est pas traité. Une consigne simple, un bouton vers la page Rappels produits.
 */
export function RecallBanner({ alerts, query, large }: { alerts: readonly OpenRecallAlert[]; query: string; large?: boolean }) {
  if (!alerts.length) return null;
  const sure = alerts.filter((a) => a.strength !== "a_verifier").length;
  const title = sure
    ? `${sure > 1 ? `${sure} produits rappelés` : "Produit rappelé"} dans vos achats : ne pas servir`
    : `${alerts.length > 1 ? `${alerts.length} rappels` : "Un rappel"} à vérifier dans vos produits`;
  return (
    <section role="alert" aria-label="Rappels de produits à traiter" data-recall-banner
      className={cn("rounded-2xl border-2 p-4 shadow-xs", sure ? "border-danger bg-danger/[0.08]" : "border-warning bg-warning/[0.10]")}>
      <div className="flex items-start gap-3">
        <ShieldAlert className={cn("shrink-0", large ? "h-8 w-8" : "h-6 w-6", sure ? "text-danger" : "text-warning")} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className={cn("font-bold text-fg", large ? "text-lg" : "text-[15px]")}>{title}</p>
          <ul className="mt-1 space-y-0.5 text-sm text-fg">
            {alerts.slice(0, 3).map((a) => (
              <li key={a.actionId}>
                <span className="font-semibold">{a.label}</span>{a.brand ? ` · ${a.brand}` : ""}
                <span className={cn("ml-2 text-xs font-semibold", a.strength === "a_verifier" ? "text-warning" : "text-danger")}>{a.strength === "a_verifier" ? "à vérifier" : a.strength === "probable" ? "probablement concerné" : "concerné"}</span>
                <span className="ml-2 text-[11px] text-muted">rappel du {day(a.publishedAt)}</span>
              </li>
            ))}
            {alerts.length > 3 && <li className="text-xs text-muted">et {alerts.length - 3} autre(s)</li>}
          </ul>
          <p className="mt-2 text-sm text-fg">
            {sure ? "Cherchez le produit en réserve, en chambre froide et dans les préparations. S'il est là : mettez-le à part et ne le servez pas." : "Regardez si vous avez ce produit et ce lot : la marque et le nom ressemblent à un de vos produits."}
          </p>
          <Link href={`/haccp/rappels${query}`}
            className={cn("mt-3 inline-flex items-center rounded-[10px] px-4 font-semibold shadow-xs touch-manipulation", large ? "h-12 text-base" : "h-11 text-sm", sure ? "bg-danger text-white hover:bg-danger/90" : "border border-warning bg-surface text-fg hover:bg-surface-2")}>
            Voir quoi faire
          </Link>
        </div>
      </div>
    </section>
  );
}
