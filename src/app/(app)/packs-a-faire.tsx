/** Accueil : « À faire », les tâches rangées par importance. */
import { insecable } from "@/lib/format/espaces";
import Link from "next/link";
import { avecLieu } from "@/lib/home/lieu";
import {
  Boxes,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Info,
  LineChart,
  Megaphone,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { Ensuite } from "@/components/ui/ensuite";
import { Alert } from "@/components/ui/primitives";
import {
  LEVELS,
  foldTasks,
  type TodoTask,
  TIME_CHOICES,
  emptyTodoMessage,
  fitInTime,
  laterText,
  momentText,
  sortedByMoment,
  offersTimeChoice,
  formatMinutes,
  plural,
  totalMinutes,
  type TodoLevel,
  type TodoModule,
} from "@/lib/home/todo";
import type { HomeTodo } from "@/lib/services/steering/home-todo";
import { toneStyle } from "./packs-commun";

/** Couleur de pastille par niveau (mêmes tons que RH « À surveiller »). */
const LEVEL_TONE: Record<TodoLevel, { text: string; dot: string }> = {
  urgent: { text: "text-danger", dot: "bg-danger" },
  jour: { text: "text-warning", dot: "bg-wait" },
  semaine: { text: "text-accent", dot: "bg-navy-dot" },
  temps: { text: "text-muted", dot: "bg-muted" },
};
const MODULE_ICON: Record<TodoModule, LucideIcon> = {
  haccp: ShieldCheck,
  rh: CalendarRange,
  achats: Boxes,
  marketing: Megaphone,
  finance: LineChart,
  administratif: FileText,
};

/** Une tâche : toute la ligne mène au geste à faire. */
function TaskRow({ t }: { t: TodoTask }) {
  const I = MODULE_ICON[t.module];
  const urgent = t.level === "urgent";
  return (
    <li style={toneStyle(t.module)} data-todo={t.key}>
      <Link
        href={t.href}
        className={`group flex min-h-16 flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border px-3 py-2.5 shadow-xs touch-manipulation hover:shadow-card sm:gap-x-3.5 sm:px-3.5 ${urgent ? "border-danger/30 bg-danger/3" : "border-border bg-surface"}`}
      >
        <span
          aria-hidden
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--tone-soft)] text-[var(--tone)]"
        >
          <I className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1 basis-30">
          {/* Une consigne urgente se lit en entier : « ne rien jeter » devenait « ne rie… » sur un petit téléphone (C08-242). */}
          <span className={`text-body font-semibold leading-snug text-fg ${urgent ? "block" : "line-clamp-3"}`}>
            {insecable(t.title)}
          </span>
          <span
            className={`line-clamp-3 text-meta leading-snug sm:line-clamp-2 ${urgent ? "font-semibold text-danger" : "text-muted"}`}
          >
            {insecable(t.detail)}
          </span>
        </span>
        <span className="shrink-0 whitespace-nowrap text-right text-xs text-muted">
          {formatMinutes(t.minutes)}
          {t.whole ? <span className="max-sm:block"> sur {formatMinutes(t.whole)}</span> : null}
        </span>
        <span
          className={`hidden shrink-0 rounded-btn px-3.5 py-2 text-meta font-semibold sm:inline-block sm:min-w-24 sm:text-center ${t.level !== "temps" ? "bg-accent text-white" : "bg-surface-2 text-accent"}`}
        >
          {t.action}
        </span>
        <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-muted sm:hidden" />
      </Link>
    </li>
  );
}

type Taches = { todo: HomeTodo; time: number | null; home: string };

export function AFaire({
  todo,
  time,
  home,
  lieu,
  empty,
  urgent,
}: Taches & { lieu: string | null; empty: ReturnType<typeof emptyTodoMessage>; urgent: boolean }) {
  return (
    <section aria-labelledby="a-faire" className="min-w-0">
      <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:items-end lg:justify-between" data-home-todo-head>
        <Total todo={todo} time={time} urgent={urgent} />
        {offersTimeChoice(todo.tasks, time) && (
          <nav
            aria-label="Temps dont je dispose"
            className="flex flex-wrap items-center gap-1.5 text-meta text-muted lg:shrink-0 lg:flex-nowrap"
            data-home-time
          >
            <span className="mr-0.5 hidden sm:inline">J&apos;ai</span>
            {TIME_CHOICES.map((c) => (
              <Link
                key={c.label}
                href={c.minutes === null ? home : avecLieu(`/?temps=${c.minutes}`, lieu)}
                aria-current={c.minutes === time ? "true" : undefined}
                className={`rounded-full border px-3.5 py-1.5 font-medium touch-manipulation ${c.minutes === time ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-border bg-surface text-fg hover:border-accent"}`}
              >
                {c.label}
              </Link>
            ))}
          </nav>
        )}
      </div>
      {todo.tasks.length > 0 && todo.failed.length > 0 && (
        <div className="mb-3" data-home-todo-failed>
          <Alert tone="warning" title={empty.title}>
            {empty.text}
          </Alert>
        </div>
      )}
      {todo.tasks.length === 0 ? <RienAFaire empty={empty} /> : <Niveaux todo={todo} time={time} home={home} />}
    </section>
  );
}

function Total({ todo, time, urgent }: Omit<Taches, "home"> & { urgent: boolean }) {
  const { shown } = fitInTime(todo.tasks, time);
  const minutes = totalMinutes(shown);
  return (
    <div className="min-w-0">
      <h2 id="a-faire" className="scroll-mt-24 text-lead font-semibold text-fg">
        À faire
      </h2>
      {todo.tasks.length > 0 && (
        <p className="text-meta text-muted" data-home-todo-total>
          {time === null
            ? `${plural(todo.tasks.length, "tâche")} · environ ${formatMinutes(minutes)}`
            : `${shown.length > 1 ? `Les ${shown.length} tâches les plus importantes` : "La tâche la plus importante"} · ${formatMinutes(minutes)}`}
          {/* « équipe et finance d'abord » n'a de sens que si l'ordre départage plusieurs modules (C08-160). */}
          {sortedByMoment(todo.tasks) && (
            <span className="max-sm:hidden" data-home-moment={todo.moment.code}>
              {" "}
              · {momentText(todo.moment, urgent, todo.tasks)}
            </span>
          )}
        </p>
      )}
      {todo.sites.total > todo.sites.read && (
        <p className="mt-0.5 text-meta text-muted" data-home-todo-sites>
          {todo.sites.read} établissements sur {todo.sites.total} lus ici. Les pages des modules montrent tous les
          établissements.
        </p>
      )}
    </div>
  );
}

function RienAFaire({ empty }: { empty: ReturnType<typeof emptyTodoMessage> }) {
  return (
    <div
      className={`flex items-center gap-4 rounded-2xl px-5 py-4 ${empty.ok ? "bg-ok-soft text-ok-ink" : "border border-border bg-surface text-fg"}`}
      data-home-todo-empty={empty.ok ? "ok" : "info"}
    >
      <span
        aria-hidden
        className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${empty.ok ? "bg-ok text-white" : "bg-surface-2 text-muted"}`}
      >
        {empty.ok ? <Check className="h-5 w-5" strokeWidth={3} /> : <Info className="h-5 w-5" />}
      </span>
      <div>
        <p className="text-body font-semibold">{empty.title}</p>
        <p className="text-sm">{empty.text}</p>
        {empty.lien && (
          <Link
            href={empty.lien.href}
            className="inline-flex min-h-11 items-center text-sm font-semibold text-accent"
            data-home-todo-lien
          >
            {empty.lien.label}
          </Link>
        )}
      </div>
    </div>
  );
}

function Niveaux({ todo, time, home }: Taches) {
  const { shown, hidden: later, hiddenUrgent } = fitInTime(todo.tasks, time);
  return (
    <div className="space-y-5" data-home-todo>
      {LEVELS.map((l) => {
        const list = shown.filter((t) => t.level === l.code);
        if (!list.length) return null;
        const tone = LEVEL_TONE[l.code];
        const { first, rest } = time === null ? foldTasks(l.code, list) : { first: list, rest: [] };
        return (
          <section key={l.code} aria-label={l.label} data-level={l.code}>
            <h3 className={`mb-2 flex items-center gap-2 text-sm font-semibold ${tone.text}`}>
              <span aria-hidden className={`h-2 w-2 rounded-full ${tone.dot}`} />
              {l.label}
              {l.hint && <span className="font-medium normal-case tracking-normal text-muted">· {l.hint}</span>}
            </h3>
            <ul className="space-y-2">
              {first.map((t) => (
                <TaskRow key={t.key} t={t} />
              ))}
            </ul>
            {rest.length > 0 && (
              <details className="group mt-2" data-home-todo-rest>
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center gap-1 rounded-2xl bg-surface-2 px-3 py-2 text-meta font-semibold text-accent touch-manipulation">
                  <span className="group-open:hidden">Voir les {rest.length} autres tâches</span>
                  <span className="hidden group-open:inline">Réduire</span>
                  <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                {/* Repliées : elles se préparent une fois l'accueil affiché. */}
                <Ensuite>
                  <ul className="mt-2 space-y-2">
                    {rest.map((t) => (
                      <TaskRow key={t.key} t={t} />
                    ))}
                  </ul>
                </Ensuite>
              </details>
            )}
          </section>
        );
      })}
      {later > 0 && (
        <Link
          href={home}
          className="block rounded-2xl bg-surface-2 p-3.5 text-center text-meta text-muted hover:text-fg"
          data-home-todo-more
        >
          {laterText(later, hiddenUrgent)}
        </Link>
      )}
    </div>
  );
}
