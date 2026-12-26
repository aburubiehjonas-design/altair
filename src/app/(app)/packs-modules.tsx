/** Accueil : « Mes modules », une tuile par module ouvert. */
import { cn } from "@/components/ui/cn";
import Link from "next/link";
import { avecLieu } from "@/lib/home/lieu";
import { homeModules } from "@/lib/home/modules";
import { FileText } from "lucide-react";
import { PACKS, type PackCode } from "@/lib/modules/packs";
import { plural } from "@/lib/home/todo";
import type { HomeTodo } from "@/lib/services/steering/home-todo";
import { PACK_ICON, toneStyle } from "./packs-commun";

const NAV_ORDER: readonly PackCode[] = ["haccp", "rh", "achats", "finance", "marketing"];

/** Tuile de « Mes modules » : serrée au téléphone et dans la colonne de droite, pour ne jamais couper un nom au milieu. */
const MODULE_TILE =
  "flex min-h-14 items-center gap-1.5 rounded-xl border border-border bg-surface px-2 py-2.5 text-meta font-semibold text-fg hover:border-[var(--tone)] max-[359px]:gap-1 max-[359px]:px-1.5 max-[359px]:[&>span:first-child]:w-6 sm:max-xl:gap-2.5 sm:max-xl:px-3";

export function MesModules({
  packs,
  menuHref,
  todo,
  canManage,
  manageOpen,
  administratifHref,
  home,
  lieu,
}: {
  packs: readonly PackCode[];
  menuHref: Partial<Record<string, string>>;
  todo: HomeTodo;
  canManage: boolean;
  manageOpen: boolean;
  administratifHref: string | null;
  home: string;
  lieu: string | null;
}) {
  // Audit design D-01 (v0.751) : même ordre que les onglets du haut et le menu (HACCP, RH, Achats, Finance, Marketing).
  // Un module fermé à cette personne se dit en une ligne : ses tuiles grises sans effet prenaient la place (C08-158).
  const { open, closed } = homeModules(packs, NAV_ORDER, menuHref);
  return (
    <>
      <div className="mt-8 flex items-baseline justify-between gap-3">
        <h2 className="text-lead font-semibold text-fg">Mes modules</h2>
        {canManage &&
          (manageOpen ? (
            <Link href={home} className="inline-flex min-h-8 items-center text-meta font-semibold text-accent">
              Fermer
            </Link>
          ) : (
            <Link
              href={avecLieu("/?modules=1#gerer-modules", lieu)}
              className="inline-flex min-h-8 items-center text-meta font-semibold text-accent"
            >
              Gérer mes modules
            </Link>
          ))}
      </div>
      {/* Audit design D-17 (v0.754) : à partir de la tablette, les modules se partagent toute la largeur sur une ligne
          (3, 4 ou 5 tuiles), sans case vide au bout. */}
      <div
        className={cn(
          "mt-2.5 grid grid-cols-[repeat(auto-fit,minmax(max(8rem,40%),1fr))] gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(max(9rem,30%),1fr))] xl:grid-cols-[repeat(auto-fit,minmax(max(8rem,40%),1fr))]",
          // Six tuiles sur une ligne coupaient « Administratif » en deux : deux lignes de trois.
          open.length + (administratifHref ? 1 : 0) < 6 &&
            "md:max-xl:grid-cols-[repeat(auto-fit,minmax(min(9rem,100%),1fr))]",
        )}
        data-packs-home
      >
        {open.map(({ p, href }) => (
          <Tuile key={p.code} p={p} href={href} n={todo.byModule[p.code] ?? 0} />
        ))}
        {administratifHref && (
          <Link
            href={administratifHref}
            data-pack="administratif"
            style={toneStyle("administratif")}
            className={MODULE_TILE}
          >
            <span
              aria-hidden
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--tone-soft)] text-[var(--tone)]"
            >
              <FileText className="h-4 w-4" />
            </span>
            <span className="line-clamp-2 min-w-0 flex-1 leading-snug">Administratif</span>
            {todo.byModule.administratif > 0 && (
              <span
                className="num text-xs font-medium text-muted"
                aria-label={plural(todo.byModule.administratif, "tâche")}
              >
                {todo.byModule.administratif}
              </span>
            )}
          </Link>
        )}
      </div>
      {closed.length > 0 && (
        <p className="mt-2 text-meta text-muted" data-packs-closed>
          Pas dans votre accès : {closed.join(", ")}.
        </p>
      )}
    </>
  );
}

function Tuile({ p, href, n }: { p: (typeof PACKS)[number]; href: string; n: number }) {
  const I = PACK_ICON[p.code];
  return (
    <Link href={href} data-pack={p.code} style={toneStyle(p.code)} className={MODULE_TILE}>
      <span
        aria-hidden
        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--tone-soft)] text-[var(--tone)]"
      >
        <I className="h-4 w-4" />
      </span>
      <span className="line-clamp-2 min-w-0 flex-1 leading-snug">{p.label}</span>
      {n > 0 && (
        <span className="num text-xs font-medium text-muted" aria-label={plural(n, "tâche")}>
          {n}
        </span>
      )}
    </Link>
  );
}
