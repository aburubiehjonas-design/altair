import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { publishedWeek } from "@/lib/services/team/employee-mon-planning";
import { requestMyEmployee } from "@/app/(app)/request-cache";
import { mySignatures } from "@/lib/services/team/signatures";
import { DAY_LABELS, absenceShort, addDays, mondayOf, shortDate } from "@/lib/team/planning";
import { isCalendarDay } from "@/lib/format/date-heure";
import { todayParis } from "@/lib/web/scope";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { ShowToday } from "./show-today";

const VIEWS = [
  { key: "shifts", label: "Mes shifts" },
  { key: "jour", label: "Jour" },
  { key: "semaine", label: "Semaine" },
] as const;
/** « Absent » à côté d'un service du soir : absent le matin seulement, il faut le dire. */
const absenceText = (a: { kind: string; part: string }) =>
  absenceShort(a.kind) + (a.part === "matin" ? " (matin)" : a.part === "apres_midi" ? " (après-midi)" : "");
type View = (typeof VIEWS)[number]["key"];

/**
 * Planning de l'équipe (vues Jour et Semaine) de l'espace salarié. Rendu dans « Mon espace » (/mon-planning/equipe,
 * audit RH RHP-07, v0.598) et encore à /moi pour les applications des stores qui n'ouvrent pas Mon espace.
 */
export async function TeamPlanningScreen({
  sp,
  base,
  signHref,
  title,
  description,
}: {
  sp: Record<string, string | undefined>;
  base: string;
  /** Page où se signent les documents en attente. */
  signHref: string;
  /** Titre de la page (audit RH du 21/12, RH-13 : « L'équipe » ne doit pas s'ouvrir sur « Bonjour … »). */
  title?: string;
  description?: string;
}) {
  const s = await requirePage("self.view");
  // Compte « Mon planning seulement » : son planning, pas celui des collègues (comme avant à /moi).
  if (isPlanningOnly(s.ctx)) redirect("/mon-planning");
  const today = todayParis();
  const date = sp.date && isCalendarDay(sp.date) ? sp.date : today;
  const view: View = sp.vue === "jour" || sp.vue === "semaine" ? sp.vue : ("shifts" as View);
  // v0.276 : « Mes shifts » est dans l'application « Mon espace » ; ici ne restent que les vues de l'équipe (Jour, Semaine).
  if (view === "shifts") redirect(`/mon-planning${sp.date && isCalendarDay(sp.date) ? `?date=${sp.date}` : ""}`);
  const me = await requestMyEmployee(s.ctx);
  if (!me) {
    return (
      <>
        <PageHeader eyebrow="Mon espace" title="Mon planning" />
        <EmptyState title="Votre compte n'est relié à aucune fiche salarié">
          L&apos;espace salarié affiche le planning publié, les documents et le profil d&apos;un salarié. Votre
          responsable ouvre cet accès depuis votre fiche (Équipe › fiche › Accès salarié).
        </EmptyState>
      </>
    );
  }
  const [w, signatures] = await Promise.all([publishedWeek(s.ctx, date), mySignatures(s.ctx)]);
  const toSign = signatures.filter((x) => x.status === "en_attente" && x.expiresAt > new Date()).length;
  const step = view === "jour" ? 1 : 7;
  const href = (d: string, v: View = view) => `${base}?vue=${v}&date=${d}`;
  const monday = mondayOf(date);
  const past = monday < mondayOf(today);
  // « Aujourd'hui » ne ramène nulle part quand la semaine affichée est déjà la bonne.
  const current = view === "semaine" ? monday === mondayOf(today) : date === today;
  return (
    <>
      <PageHeader
        eyebrow="Mon espace"
        title={title ?? `Bonjour ${me.firstName}`}
        description={description ?? "Votre planning publié par votre responsable."}
      />
      {toSign > 0 && (
        <div className="mb-4">
          <Alert tone="info" title={`${toSign} document${toSign > 1 ? "s" : ""} à signer`}>
            <Link href={signHref} className="text-accent underline">
              Les lire et les signer
            </Link>
          </Alert>
        </div>
      )}
      <nav
        aria-label="Affichage"
        className="mb-4 flex gap-1 rounded-xl border border-border bg-surface p-1 text-sm shadow-xs sm:w-fit"
      >
        {VIEWS.map((v) => (
          <Link
            key={v.key}
            href={href(date, v.key)}
            aria-current={view === v.key ? "page" : undefined}
            className={cn(
              "flex-1 rounded-lg px-3 py-1.5 text-center pointer-coarse:py-3",
              view === v.key
                ? "bg-accent-soft font-semibold text-fg"
                : "font-medium text-muted hover:bg-surface-2 hover:text-fg",
            )}
          >
            {v.label}
          </Link>
        ))}
      </nav>
      <div className="mb-4 flex items-center gap-2">
        <Link
          href={href(addDays(date, -step))}
          className="grid h-10 w-9 shrink-0 place-items-center pointer-coarse:h-11 pointer-coarse:w-11 rounded-btn border border-border bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
          aria-label="Période précédente"
        >
          <ChevronLeft className="h-4 w-4" />
        </Link>
        <p className="min-w-0 flex-1 text-center text-sm font-semibold text-fg">
          {view === "jour"
            ? `${DAY_LABELS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]} ${shortDate(date)}`
            : `Semaine du ${shortDate(monday)} au ${shortDate(addDays(monday, 6))}`}
        </p>
        <Link
          href={href(addDays(date, step))}
          className="grid h-10 w-9 shrink-0 place-items-center pointer-coarse:h-11 pointer-coarse:w-11 rounded-btn border border-border bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
          aria-label="Période suivante"
        >
          <ChevronRight className="h-4 w-4" />
        </Link>
        {!current && (
          <Link
            href={href(today)}
            className="inline-flex h-10 shrink-0 items-center rounded-btn border border-border px-3 text-xs pointer-coarse:h-11 bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
          >
            Aujourd&apos;hui
          </Link>
        )}
      </div>

      {!w.published ? (
        <EmptyState title={past ? "Pas de planning publié" : "Planning pas encore publié"}>
          {past
            ? "Aucun planning n'a été publié pour cette semaine passée."
            : "Votre responsable n'a pas encore publié le planning de cette semaine."}
        </EmptyState>
      ) : (
        <>
          {/* Semaine passée : « Vérifiez vos horaires » n'appelle plus aucun geste. */}
          {w.changedAt && !past && (
            <div className="mb-4">
              <Alert tone="warning" title="Ce planning a été modifié depuis sa publication.">
                Vérifiez vos horaires.
              </Alert>
            </div>
          )}
          {view === "jour" && (
            <Card>
              {(() => {
                const people = w.people
                  .map((p) => ({
                    ...p,
                    day: p.shifts.filter((x) => x.date === date),
                    abs: p.absences.filter((a) => a.date === date),
                  }))
                  .filter((p) => p.day.length || p.abs.length);
                const open = w.unassigned.filter((x) => x.date === date);
                if (!people.length && !open.length)
                  return <p className="text-sm text-muted">Personne n&apos;est planifié ce jour-là.</p>;
                return (
                  <ul className="divide-y divide-border">
                    {people.map((p) => (
                      <li
                        key={p.id}
                        className={cn(
                          "flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm",
                          p.isMe && "font-medium",
                        )}
                      >
                        <span>
                          {p.name}
                          {p.isMe && " (moi)"} <span className="text-xs font-normal text-muted">· {p.team}</span>
                        </span>
                        <span className="text-right">
                          {[
                            ...p.day.map((x) => `${x.startTime} – ${x.endTime}`),
                            ...new Set(p.abs.map((a) => absenceText(a))),
                          ].join(" · ")}
                        </span>
                      </li>
                    ))}
                    {open.map((x) => (
                      <li
                        key={x.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm text-warning"
                        data-open-shift
                      >
                        <span>
                          À pourvoir <span className="text-xs">· {x.team}</span>
                        </span>
                        <span className="text-right">
                          {x.startTime} – {x.endTime}
                        </span>
                      </li>
                    ))}
                  </ul>
                );
              })()}
            </Card>
          )}
          {view === "semaine" && (
            <Card className="overflow-x-auto p-0" tabIndex={0} role="region" aria-label="Planning de la semaine">
              <ShowToday week={monday} />
              <table className="w-full min-w-[720px] border-collapse text-xs">
                <thead>
                  <tr className="bg-surface-2/70">
                    <th className="sticky left-0 bg-surface-2 px-3 py-2.5 text-left font-semibold text-muted">
                      Équipe
                    </th>
                    {w.days.map((d, i) => (
                      <th
                        key={d}
                        data-today={d === today || undefined}
                        className={cn("px-2 py-2.5 text-left font-semibold text-muted", d === today && "text-accent")}
                      >
                        {DAY_LABELS[i]!.slice(0, 3)} {shortDate(d)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {w.people.map((p) => (
                    <tr key={p.id} className={cn("border-t border-border", p.isMe && "bg-accent-soft/40")}>
                      <th scope="row" className="sticky left-0 bg-surface px-3 py-2 text-left font-medium">
                        {p.name}
                        <span className="block text-xs font-normal text-muted">{p.team}</span>
                      </th>
                      {w.days.map((d) => (
                        <td key={d} className="px-2 py-2 align-top">
                          {p.shifts
                            .filter((x) => x.date === d)
                            .map((x) => (
                              <div key={x.id} className="whitespace-nowrap">
                                {x.startTime}–{x.endTime}
                              </div>
                            ))}
                          {[...new Set(p.absences.filter((a) => a.date === d).map((a) => absenceText(a)))].map(
                            (label) => (
                              <div key={label} className="text-muted">
                                {label}
                              </div>
                            ),
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {w.unassigned.length > 0 && (
                    <tr className="border-t border-border">
                      <th scope="row" className="sticky left-0 bg-surface px-3 py-2 text-left font-medium text-warning">
                        À pourvoir
                      </th>
                      {w.days.map((d) => (
                        <td key={d} className="px-2 py-2 align-top text-warning">
                          {w.unassigned
                            .filter((x) => x.date === d)
                            .map((x) => (
                              <div key={x.id}>
                                {x.startTime}–{x.endTime} · {x.team}
                              </div>
                            ))}
                        </td>
                      ))}
                    </tr>
                  )}
                </tbody>
              </table>
            </Card>
          )}
        </>
      )}
    </>
  );
}
