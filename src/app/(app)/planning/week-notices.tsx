import Link from "next/link";
import { Check, PenLine, UtensilsCrossed } from "lucide-react";
import { absenceLabel, addDays, shiftColor, templateHours } from "@/lib/team/planning";
import { nomsCourts } from "@/lib/team/noms-courts";
import { cn } from "@/components/ui/cn";
import { DraggableAbsence, DraggableTemplate } from "./dnd";
import { pluriel } from "@/lib/format/pluriel";
import { LatinNamesNotice } from "@/components/team/latin-names-notice";
import { hm } from "./format";
import type { PlanningView } from "./view-data";
import { FreeAbsentShifts } from "./shifts-absents";
import { avantDePublier } from "@/lib/team/avant-publier";

/** Grande équipe : quelques noms suffisent, « Relancer » mène à la liste entière. */
const NOMS_MAX = 12;

/** Semaine pas encore envoyée à l'équipe : ce qu'il faut avoir vu avant de toucher « Publier » (tour 228). */
function AvantDePublier({ v, noms }: { v: PlanningView; noms: Map<string, string> }) {
  const { w, canManage, today, monday, department } = v;
  if (!canManage || w.status === "publie" || addDays(monday, 6) < today) return null;
  const points = avantDePublier(w, (id) => noms.get(id) ?? "", department);
  if (!points.length) return null;
  return (
    <details
      className="mb-2 rounded-xl border border-border bg-surface px-3 text-meta print:hidden"
      data-avant-publier
      open={points.length <= 2}
    >
      <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 py-2 font-semibold text-fg">
        <span>Avant de publier :</span>
        <span className="font-normal text-muted">{points.map((p) => p.titre).join(" · ")}</span>
      </summary>
      <ul className="space-y-1.5 pb-3">
        {points.map((p) => (
          <li key={p.titre} data-avant-publier-point={p.cle}>
            <b className="font-semibold">{p.titre}</b>, {p.detail}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** État de la semaine, signatures à relancer, modèles à glisser. */
export function WeekNotices({ v }: { v: PlanningView }) {
  const { est, monday, vue, unsigned, w, canManage, statusBadge, templates, favoriteAbsences, sigs } = v;
  const noms = nomsCourts(w.rows.map((r) => r.employee));
  return (
    <>
      {
        <p className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs" data-week-status>
          {statusBadge}
          {v.annonce && (
            <span className="text-muted" data-annonce={v.annonce.state}>
              {v.annonce.state === "attend"
                ? "Les personnes concernées seront prévenues d'ici quelques minutes."
                : v.annonce.state === "dit"
                  ? `Personnes concernées prévenues le ${v.annonce.at!.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" }).replace(/,? /, " à ")}.`
                  : "Aucun horaire déjà reçu n'a changé."}
            </span>
          )}
          {w.unassigned.length > 0 && (
            <span className="text-warning">
              {pluriel(w.unassigned.length, "shift non assigné", "shifts non assignés")}
            </span>
          )}
          {w.alerts.length > 0 && (
            <a href="#alertes" className="inline-flex min-h-6 items-center text-danger hover:underline">
              {pluriel(w.alerts.length, "alerte")}
            </a>
          )}
          {sigs.size > 0 &&
            (() => {
              const signed = [...sigs.values()].filter((v) => v.status === "signe").length;
              return (
                <span className={signed === sigs.size ? "text-success" : "text-muted"} data-signatures-summary>
                  {signed === sigs.size ? (
                    <>
                      <Check aria-hidden className="inline h-4 w-4 -mt-0.5" /> Tous les horaires de la semaine sont
                      signés
                    </>
                  ) : (
                    <>
                      <PenLine aria-hidden className="inline h-4 w-4 -mt-0.5" /> {signed}/{sigs.size}{" "}
                      {signed > 1 ? "signés" : "signé"}
                    </>
                  )}
                </span>
              );
            })()}
        </p>
      }
      {v.absents.slice(0, NOMS_MAX).map((x) => (
        <FreeAbsentShifts
          key={x.employeeId}
          est={est.id}
          from={monday}
          name={noms.get(x.employeeId) ?? "Un salarié"}
          x={x}
        />
      ))}
      <AvantDePublier v={v} noms={noms} />
      {canManage && (
        <LatinNamesNotice
          people={w.rows.map((r) => ({ id: r.employee.id, name: `${r.employee.firstName} ${r.employee.lastName}` }))}
        />
      )}
      {canManage && unsigned.length > 0 && (
        <div
          className="mb-2 rounded-xl border border-wait-line-3 bg-wait-cream px-3 py-2 text-meta text-wait-ink print:hidden"
          data-signatures-alert
        >
          {unsigned.length === 1
            ? "1 salarié n'a pas encore signé"
            : `${unsigned.length} salariés n'ont pas encore signé`}{" "}
          ses horaires de la semaine :{" "}
          {w.rows
            .filter((r) => unsigned.includes(r.employee.id))
            .slice(0, NOMS_MAX)
            .map((r) => noms.get(r.employee.id))
            .join(", ")}
          {unsigned.length > NOMS_MAX && ` et ${pluriel(unsigned.length - NOMS_MAX, "autre")}`}{" "}
          <Link
            href={`/planning/signatures?e=${est.id}&periode=semaine&debut=${monday}`}
            className="font-bold underline"
          >
            Relancer
          </Link>
        </div>
      )}
      {canManage && vue === "semaine" && w.rows.length > 0 && (templates.length > 0 || favoriteAbsences.length > 0) && (
        <div className="mb-2 hidden flex-wrap items-center gap-1.5 text-xs sm:flex print:hidden" data-template-palette>
          <span className="text-muted">Glisser sur la grille :</span>
          {templates.map((t) => (
            <DraggableTemplate
              key={t.id}
              id={t.id}
              title={`${templateHours(t)}${t.breakMinutes ? `, pause ${t.breakMinutes} min` : ""}${t.meals ? ", repas sur place compris" : ""}`}
              className={cn("rounded-md border px-2 py-0.5", shiftColor({ color: t.color, team: t.team ?? "" }).cls)}
            >
              {t.name}{" "}
              <span className="num text-muted">
                {hm(t.startTime)}–{hm(t.endTime)}
              </span>
              {t.meals > 0 && (
                <span role="img" aria-label="repas sur place compris">
                  {" "}
                  <UtensilsCrossed aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" />
                </span>
              )}
            </DraggableTemplate>
          ))}
          {/* v0.318 : absences en favori (Repos hebdomadaire par défaut), à glisser sur la case d'un salarié. */}
          {favoriteAbsences.map((k) => (
            <DraggableAbsence
              key={k}
              kind={k}
              title="Glisser sur la case d'un salarié"
              className={cn(
                "rounded-md border px-2 py-0.5 font-semibold",
                k === "repos_hebdo" ? "border-fg/20 bg-fg/70 text-bg" : "border-border bg-surface-2 text-fg",
              )}
            >
              ★ {absenceLabel(k)}
            </DraggableAbsence>
          ))}
          <Link
            href={`/planning/modeles?e=${est.id}`}
            className="ml-1 text-muted underline-offset-2 hover:text-fg hover:underline"
          >
            Gérer les favoris
          </Link>
        </div>
      )}
    </>
  );
}
