import { EcranAJour } from "@/components/haccp/ecran-a-jour";
import Link from "next/link";
import { avecLieu } from "@/lib/home/lieu";
import { SlidersHorizontal } from "lucide-react";
import { type PackCode } from "@/lib/modules/packs";
import { RecentPagesStrip } from "@/components/shell/recent-pages-strip";
import { Ensuite } from "@/components/ui/ensuite";
import { Alert } from "@/components/ui/primitives";
import { emptyTodoMessage } from "@/lib/home/todo";
import type { HomeTodo } from "@/lib/services/steering/home-todo";
import type { HomeItemKey } from "@/lib/home/prefs";
import { AFaire } from "./packs-a-faire";
import { MesModules } from "./packs-modules";
import { ReglagesModules } from "./packs-reglages";

/**
 * Accueil (audit 360°, v0.891) : l'état du restaurant en moins de 10 secondes. Dans l'ordre : « En bref », les chiffres
 * clés, la journée, puis « À faire » (v0.448), les tâches de la direction rangées par importance (src/lib/home/todo.ts), avec « J'ai 15 min / 30 min / 1 h / Tout ». « Mes modules » devient une rangée de
 * tuiles en bas (nombre de tâches par module) ; la direction coche ses modules dans « Gérer mes modules ».
 */
export function PacksHome({
  firstName,
  packs,
  hiddenNotice,
  todo,
  time,
  longDay,
  canManage = false,
  manageOpen = false,
  reservations = 0,
  tablettes = {},
  briefing = null,
  figures = null,
  setup = null,
  setupFirst = false,
  hidden = new Set(),
  display = null,
  displayOpen = false,
  placeName = null,
  administratifHref = null,
  menuHref = {},
  lieu = null,
  hautRempli = false,
}: {
  firstName: string;
  packs: readonly PackCode[];
  hiddenNotice: boolean;
  todo: HomeTodo;
  time: number | null;
  longDay: string;
  /** Peut changer les modules du compte (droit et tous les établissements). */
  canManage?: boolean;
  manageOpen?: boolean;
  /** Réservations à venir, dites avant de masquer Marketing. */
  reservations?: number;
  /** Appareils partagés en service, par module. */
  tablettes?: Partial<Record<PackCode, number>>;
  /** « Aujourd'hui » : équipe, HACCP, livraisons et réservations du jour. */
  briefing?: React.ReactNode;
  /** « En bref » et « Chiffres clés » (pack Finance et droits ventes et finance). */
  figures?: React.ReactNode;
  /** Carte « Mise en place » d'un compte neuf (src/lib/home/setup.ts) ; null quand l'essentiel est paramétré. */
  setup?: React.ReactNode;
  /** Compte tout neuf : la mise en place passe avant le reste ; ensuite elle suit les tâches. */
  setupFirst?: boolean;
  /** Blocs masqués par la personne (src/lib/home/prefs.ts). */
  hidden?: ReadonlySet<HomeItemKey>;
  /** Formulaire « Personnaliser », affiché si `displayOpen`. */
  display?: React.ReactNode;
  displayOpen?: boolean;
  /** Restaurant choisi dans l'en-tête, null quand la page les montre tous. */
  placeName?: string | null;
  /** Page d'ouverture d'Administratif, commun à tous les comptes ; null si la personne n'y a pas accès. */
  administratifHref?: string | null;
  /** Page ouverte par le menu pour chaque module, la même que dans l'accueil. */
  menuHref?: Partial<Record<string, string>>;
  /** Restaurant (ou « all ») demandé par l'adresse, gardé par les liens de l'accueil vers lui-même. */
  lieu?: string | null;
  /** Les chiffres clés remplissent déjà l'écran du téléphone : les tâches se préparent juste après l'affichage. */
  hautRempli?: boolean;
}) {
  const home = avecLieu("/", lieu);
  const urgent = todo.tasks.some((t) => t.level === "urgent");
  // Produit rappelé, intoxication, accident : ces tâches passent aussi devant la mise en place au téléphone (C08-200).
  const setupOnTop = setupFirst && !todo.tasks.some((t) => t.first);
  const empty = emptyTodoMessage(todo.covered, todo.failed, !!setup, todo.sites.total, canManage);
  const cote = (
    <>
      {/* Téléphone : après les tâches ; grand écran : à droite, où la place était vide sous les modules. */}
      {!setupOnTop && setup && <div className="mt-8">{setup}</div>}
      {!hidden.has("pages") && <RecentPagesStrip />}
      {!hidden.has("modules") && (
        <MesModules
          packs={packs}
          menuHref={menuHref}
          todo={todo}
          canManage={canManage}
          manageOpen={manageOpen}
          administratifHref={administratifHref}
          home={home}
          lieu={lieu}
        />
      )}
    </>
  );
  const grille = (
    <div className="grid items-start gap-x-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <AFaire todo={todo} time={time} home={home} lieu={lieu} empty={empty} urgent={urgent} />
      <div className="min-w-0 xl:-mt-8" data-home-side>
        {hautRempli ? cote : <Ensuite telephone>{cote}</Ensuite>}
      </div>
    </div>
  );
  return (
    <>
      <EcranAJour />
      <div className="mb-2 sm:mb-5" data-home-head>
        <p className="text-meta font-medium text-muted first-letter:uppercase">
          {longDay}
          {placeName ? ` · ${placeName}` : ""}
        </p>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <h1 className="text-xl font-semibold leading-tight tracking-[-0.02em] text-fg sm:text-2xl">
            Bonjour{firstName ? ` ${firstName}` : ""}
          </h1>
          <Link
            href={displayOpen ? home : avecLieu("/?affichage=1#affichage", lieu)}
            className="inline-flex min-h-11 items-center gap-1.5 text-meta font-semibold text-accent sm:min-h-8"
            data-home-display
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden />
            {displayOpen ? "Fermer" : "Personnaliser"}
          </Link>
        </div>
      </div>
      {displayOpen && display}
      {/* Ouvert en haut, comme « Personnaliser » : tout en bas de la page, personne ne le trouvait (C08-156). */}
      {canManage && manageOpen && (
        <ReglagesModules packs={packs} home={home} reservations={reservations} tablettes={tablettes} />
      )}
      {hiddenNotice && (
        <div className="mb-6">
          <Alert tone="info" title="Cette page n'est pas disponible pour l'instant.">
            Elle fait partie d&apos;un module qui n&apos;est pas activé sur ce compte.
          </Alert>
        </div>
      )}
      {/* Un produit rappelé ou un relevé en retard passe avant la mise en place d'un compte neuf. */}
      {setupOnTop && !urgent && setup}
      {figures}
      {setupOnTop && urgent && <div className="mt-6">{setup}</div>}
      {briefing}
      {hautRempli ? <Ensuite telephone>{grille}</Ensuite> : grille}
    </>
  );
}
