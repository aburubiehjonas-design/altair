"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ComponentType } from "react";
import { CircleHelp } from "lucide-react";
import { showToast } from "@/components/ui/toast";
import { HELP_OPEN, helpHref } from "./open";

/**
 * Ouvre l'aide de la page. C'est un vrai lien vers la page Aide : sans JavaScript, ou si le volet n'est pas là, il mène au
 * même contenu. `tablet` : une tablette de cuisine n'a pas la page Aide, donc un simple bouton. `mine` : compte salarié
 * seul, qui n'ouvre pas la page Aide non plus ; seulement sur ses pages « /moi ».
 */
export function HelpTrigger({
  variant,
  tablet = false,
  mine = false,
}: {
  variant: "icon" | "line";
  tablet?: boolean;
  mine?: boolean;
}) {
  const path = usePathname() ?? "/";
  // La page Aide est déjà l'aide.
  if (path === "/aide" || path.startsWith("/aide/")) return null;
  if (mine && path !== "/moi" && !path.startsWith("/moi/")) return null;
  const open = (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || !document.querySelector("[data-help-ready]")) return;
    e.preventDefault();
    window.dispatchEvent(new CustomEvent(HELP_OPEN));
  };
  const icon = variant === "icon";
  const className = icon
    ? "h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-surface/70 hover:text-fg pointer-coarse:h-11 pointer-coarse:w-11 " +
      (tablet ? "grid" : "hidden sm:grid")
    : (mine ? "mx-auto mt-8 flex print:hidden " : "inline-flex ") +
      "min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium text-muted hover:text-accent";
  const props = {
    onClick: open,
    className,
    "data-help-trigger": variant,
    ...(icon ? { "aria-label": "Aide sur cette page", title: "Aide sur cette page" } : {}),
  };
  const content = (
    <>
      <CircleHelp className={icon ? "h-[18px] w-[18px]" : "h-4 w-4"} aria-hidden />
      {!icon && "Besoin d'aide sur cette page ?"}
    </>
  );
  return tablet || mine ? (
    <button type="button" {...props}>
      {content}
    </button>
  ) : (
    <Link prefetch={false} href={helpHref(path)} {...props}>
      {content}
    </Link>
  );
}

/**
 * Place du volet d'aide. Son code n'est chargé qu'à la première ouverture : chaque écran d'ALTAIR porte cette place, et le
 * budget de poids (`pnpm budget:poids`) ne doit pas payer un volet que la plupart des visites n'ouvrent pas.
 */
export function PageHelp({ tablet = false, all }: { tablet?: boolean; all?: string | null }) {
  const [Panel, setPanel] = useState<ComponentType<{ tablet?: boolean; all?: string | null }> | null>(null);
  useEffect(() => {
    if (Panel) return;
    const load = () => {
      import("./page-help-panel").then(
        (m) => setPanel(() => m.PageHelpPanel),
        () => showToast("L'aide n'a pas pu s'ouvrir. Vérifiez votre connexion, puis réessayez.", "erreur"),
      );
    };
    window.addEventListener(HELP_OPEN, load);
    return () => window.removeEventListener(HELP_OPEN, load);
  }, [Panel]);
  return (
    <>
      <span hidden data-help-ready />
      {Panel && <Panel tablet={tablet} all={all} />}
    </>
  );
}
