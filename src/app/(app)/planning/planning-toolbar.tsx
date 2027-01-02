import { suiteVue } from "@/lib/team/vue-planning";
import { MonthInput } from "@/components/ui/month-input";
import Link from "next/link";
import { AlertTriangle, ChevronLeft, ChevronRight, PenLine, Printer } from "lucide-react";
import { StatsDockToggle } from "@/components/planning/stats-dock";
import { addDays, isoWeekNumber, mondayOf, shiftColor } from "@/lib/team/planning";
import { buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { WeekActions, DuplicateWeekButton } from "./editors";
import { EmployeeSearch, EstablishmentSelect, MoreMenu, WeekPicker, SelectionBar } from "./grille/barre";
import { UndoButtons } from "./grille/historique";
import { ViewSwitch } from "./view-switch";
import type { PlanningView } from "./view-data";

/** Barre du haut du planning : établissement, recherche, semaine, vues, actions. */
export function PlanningToolbar({ v }: { v: PlanningView }) {
  const { scope, est, today, monday, vue, jour, w, canManage, teamFilter, eq, base, weekHref, c, weekLabel, hourBank } =
    v;
  const memeVue = suiteVue(vue, jour);
  // Semaine sans personne : rien à publier ni à faire signer.
  const aPublier = w.rows.length > 0 || w.unassigned.length > 0 || w.status !== "brouillon";
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2" data-planning-toolbar>
        {/* v0.431 (audit R-08) puis lot 1 UX (Jonas 15/12) : sur téléphone, restaurant et recherche sur une ligne, puis les boutons
          d'un bord à l'autre, puis la semaine sur toute la largeur, sans vide à gauche ni à droite. */}
        {scope.establishments.length > 1 && (
          <EstablishmentSelect
            options={scope.establishments.map((e) => ({ id: e.id, name: e.name }))}
            value={est.id}
            hrefFor={Object.fromEntries(
              scope.establishments.map((e) => [e.id, `/planning?e=${e.id}&semaine=${monday}${memeVue}`]),
            )}
          />
        )}
        {vue === "semaine" && <EmployeeSearch />}
        <div className="order-3 flex items-center gap-1 sm:order-none max-sm:w-full max-sm:justify-between">
          <Link
            href={weekHref(addDays(monday, -7))}
            className={buttonClass("ghost", "sm") + " h-9 px-2"}
            aria-label="Semaine précédente"
          >
            <ChevronLeft className="h-4 w-4" />
          </Link>
          <WeekPicker label={weekLabel} value={vue === "jour" ? jour : monday} base={base} vue={vue} />
          <Link
            href={weekHref(addDays(monday, 7))}
            className={buttonClass("ghost", "sm") + " h-9 px-2"}
            aria-label="Semaine suivante"
          >
            <ChevronRight className="h-4 w-4" />
          </Link>
          <span className="hidden sm:inline-flex">
            <Link
              href={`${base}&semaine=${mondayOf(today)}${vue === "jour" ? `&vue=jour&jour=${today}` : ""}`}
              className={buttonClass("ghost", "sm") + " h-9"}
            >
              Aujourd&apos;hui
            </Link>
          </span>
        </div>
        <ViewSwitch base={base} monday={monday} jour={jour} vue={vue} />
        <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:ml-0 max-sm:w-full max-sm:[&>[data-week-actions]]:ml-auto">
          <UndoButtons />
          {vue === "semaine" && <SelectionBar />}
          <StatsDockToggle title={`Heures, coûts et productivité · semaine ${isoWeekNumber(monday)}`} />
          <a
            href={`/planning/pdf?e=${est.id}&semaine=${monday}${eq}`}
            target="_blank"
            rel="noopener"
            aria-label="Imprimer"
            title={`Imprimer${teamFilter ? ` (${teamFilter})` : ""}`}
            data-print
            className="hidden h-10 min-w-9 items-center justify-center gap-1.5 px-2 sm:inline-flex rounded-btn border border-border bg-surface text-meta font-semibold text-fg shadow-xs hover:bg-surface-2"
          >
            <Printer className="h-4 w-4" aria-hidden />
            <span className="hidden 2xl:inline">Imprimer</span>
          </a>
          <MoreMenu>
            <form
              action="/planning/export-mois"
              method="get"
              target="_blank"
              className="mb-1 space-y-1.5 border-b border-border px-2.5 pb-2 pt-1"
              data-month-export
            >
              <input type="hidden" name="e" value={est.id} />
              <label className="block text-xs text-muted" htmlFor="export-mois">
                Planning du mois (tableau)
              </label>
              <div className="flex gap-1.5">
                <MonthInput
                  id="export-mois"
                  name="mois"
                  required
                  defaultValue={addDays(monday, 3).slice(0, 7)}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-surface px-2 text-meta"
                />
                <button type="submit" className={buttonClass("primary", "sm") + " h-8"}>
                  PDF
                </button>
                <button
                  type="submit"
                  name="format"
                  value="xlsx"
                  className={buttonClass("secondary", "sm") + " h-8"}
                  data-month-export-xlsx
                >
                  Excel
                </button>
              </div>
            </form>
            {/* Le bouton « Imprimer » n'a pas de place au téléphone : la semaine s'y ouvre d'ici, prête à partager (tour 254). */}
            <a
              href={`/planning/pdf?e=${est.id}&semaine=${monday}${eq}`}
              target="_blank"
              rel="noopener"
              className="block rounded-lg px-2.5 py-1.5 hover:bg-surface-2 sm:hidden"
              data-week-pdf-phone
            >
              Semaine en PDF
            </a>
            <a
              href={`/planning/pdf?e=${est.id}&semaine=${monday}${eq}&format=xlsx`}
              download
              className="block rounded-lg px-2.5 py-1.5 hover:bg-surface-2"
              data-week-xlsx
            >
              Semaine en Excel
            </a>
            {/* RHP-06 (v0.596) : un seul endroit pour envoyer à la comptable. Audit UX v0.625 (A2) : seulement pour qui
                peut lire la paie. */}
            {v.canPayroll && (
              <Link
                href={`/rh/fin-de-mois?e=${est.id}&mois=${addDays(monday, 3).slice(0, 7)}`}
                className="block rounded-lg px-2.5 py-1.5 font-medium hover:bg-surface-2"
                data-month-close-link
              >
                Envoyer à la comptable (Fin de mois)
              </Link>
            )}
            {canManage && <DuplicateWeekButton c={c} week={monday} />}
            {canManage && (
              <Link
                href={`/planning/importer?e=${est.id}&semaine=${monday}`}
                className="block rounded-lg px-2.5 py-1.5 hover:bg-surface-2"
                data-planning-import-link
              >
                Importer un planning (Excel)
              </Link>
            )}
            {canManage && (
              <Link
                href={`/planning/signatures?e=${est.id}&periode=semaine&debut=${monday}`}
                className="block rounded-lg px-2.5 py-1.5 hover:bg-surface-2 sm:hidden"
                data-send-signature-phone
              >
                Envoyer à signer
              </Link>
            )}
            <Link href={`/planning/modeles?e=${est.id}`} className="block rounded-lg px-2.5 py-1.5 hover:bg-surface-2">
              Horaires types
            </Link>
            <Link
              href={`/planning/bande-heures?e=${est.id}`}
              className="block rounded-lg px-2.5 py-1.5 hover:bg-surface-2"
              data-hour-bank-link
            >
              Bande d&apos;heures{hourBank ? "" : " (désactivée)"}
            </Link>
            <Link
              href={`/planning/proposition?e=${est.id}&semaine=${monday}`}
              className="block rounded-lg px-2.5 py-1.5 hover:bg-surface-2"
              data-auto-planning-link
            >
              Planning proposé
            </Link>
            {canManage && (
              <Link
                href={`${base}&semaine=${monday}&panneau=suppression${memeVue}`}
                scroll={false}
                className="block rounded-lg px-2.5 py-1.5 hover:bg-surface-2"
              >
                Supprimer sur plusieurs jours
              </Link>
            )}
            {w.hasPublishedPdf && (
              <a
                href={`/planning/pdf?e=${est.id}&semaine=${monday}&publie=1`}
                target="_blank"
                rel="noopener"
                className="block rounded-lg px-2.5 py-1.5 hover:bg-surface-2"
                data-published-pdf
              >
                PDF publié
              </a>
            )}
            <div className="mt-1 border-t border-border pt-1">
              <p className="px-2.5 py-1 text-xs text-muted">Équipe affichée</p>
              <Link
                href={`/planning?e=${est.id}&semaine=${monday}${memeVue}`}
                aria-current={!teamFilter ? "page" : undefined}
                className={cn("block rounded-lg px-2.5 py-1.5 hover:bg-surface-2", !teamFilter && "font-semibold")}
              >
                Toutes les équipes
              </Link>
              {w.teams.map((t) => (
                <Link
                  key={t}
                  href={`/planning?e=${est.id}&semaine=${monday}&equipe=${encodeURIComponent(t)}${memeVue}`}
                  aria-current={teamFilter === t ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-surface-2",
                    teamFilter === t && "font-semibold",
                  )}
                >
                  <span aria-hidden className={cn("h-2.5 w-2.5 rounded-full border", shiftColor({ team: t }).cls)} />
                  {t}
                </Link>
              ))}
            </div>
          </MoreMenu>
          {/* UX-31 (lot 4) : les alertes de la semaine à côté de « Publier », pas seulement sous la grille (rappel, jamais bloquant). */}
          {w.alerts.length > 0 && (
            <a
              href="#alertes"
              className="inline-flex h-10 items-center gap-1.5 rounded-btn border border-danger/25 bg-danger/8 px-3 text-meta font-semibold text-danger hover:bg-danger/12 print:hidden"
              data-week-alerts
              title="Voir les alertes de la semaine (repos, durées…) : elles ne bloquent pas la publication"
            >
              <AlertTriangle className="h-4 w-4" aria-hidden />
              {w.alerts.length}
              <span className="max-sm:sr-only"> alerte{w.alerts.length > 1 ? "s" : ""}</span>
            </a>
          )}
          {canManage && aPublier && (
            <Link
              href={`/planning/signatures?e=${est.id}&periode=semaine&debut=${monday}`}
              className="hidden h-10 items-center sm:inline-flex gap-1.5 rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:bg-surface-2 print:hidden"
              data-send-signature
            >
              <PenLine className="h-4 w-4" aria-hidden />
              Envoyer à signer
            </Link>
          )}
          {canManage && aPublier && <WeekActions c={c} week={monday} published={w.status !== "brouillon"} />}
        </div>
      </div>
    </>
  );
}
