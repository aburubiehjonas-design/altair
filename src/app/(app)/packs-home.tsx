import { cn } from "@/components/ui/cn";
import { EcranAJour } from "@/components/haccp/ecran-a-jour";
import Link from "next/link";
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
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { PACKS, PACK_CODES, type PackCode } from "@/lib/modules/packs";
import { isCentralPurchasingPath } from "@/lib/purchasing/central";
import { RecentPagesStrip } from "@/components/shell/recent-pages-strip";
import { Alert, Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import {
  LEVELS,
  foldTasks,
  type TodoTask,
  TIME_CHOICES,
  emptyTodoMessage,
  fitInTime,
  laterText,
  offersTimeChoice,
  formatMinutes,
  plural,
  totalMinutes,
  type TodoLevel,
  type TodoModule,
} from "@/lib/home/todo";
import type { HomeTodo } from "@/lib/services/steering/home-todo";
import type { HomeItemKey } from "@/lib/home/prefs";
import { ActionForm } from "@/components/ui/action-form";
import { saveModulePacksAction } from "./actions";

const NAV_ORDER: readonly PackCode[] = ["haccp", "rh", "achats", "finance", "marketing"];
const PACK_ICON: Record<PackCode, LucideIcon> = {
  haccp: ShieldCheck,
  rh: CalendarRange,
  achats: Boxes,
  marketing: Megaphone,
  finance: LineChart,
};
/** Couleur du module (jetons --mod-* de globals.css), transmise aux enfants par variables CSS. */
const toneStyle = (c: PackCode | TodoModule) =>
  ({ "--tone": `var(--mod-${c})`, "--tone-soft": `var(--mod-${c}-soft)` }) as React.CSSProperties;

/** Couleur de pastille par niveau (mêmes tons que RH « À surveiller »). */
const LEVEL_TONE: Record<TodoLevel, { text: string; dot: string }> = {
  urgent: { text: "text-danger", dot: "bg-danger" },
  semaine: { text: "text-warning", dot: "bg-wait" },
  temps: { text: "text-accent", dot: "bg-navy-dot" },
};
const MODULE_ICON: Record<TodoModule, LucideIcon> = {
  haccp: ShieldCheck,
  rh: CalendarRange,
  achats: Boxes,
  marketing: Megaphone,
  finance: LineChart,
  administratif: FileText,
};
const timeHref = (m: number | null) => (m === null ? "/" : `/?temps=${m}`);

/** Tuile de « Mes modules » : serrée au téléphone et dans la colonne de droite, pour ne jamais couper un nom au milieu. */
const MODULE_TILE =
  "flex min-h-14 items-center gap-1.5 rounded-xl border border-border bg-surface px-2 py-2.5 text-meta font-semibold text-fg hover:border-[var(--tone)] max-[359px]:gap-1 max-[359px]:px-1.5 max-[359px]:[&>span:first-child]:w-6 sm:max-xl:gap-2.5 sm:max-xl:px-3";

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
          <span className="line-clamp-2 text-body font-semibold leading-snug text-fg">{t.title}</span>
          <span
            className={`line-clamp-3 text-meta leading-snug sm:line-clamp-2 ${urgent ? "font-semibold text-danger" : "text-muted"}`}
          >
            {t.detail}
          </span>
        </span>
        <span className="shrink-0 whitespace-nowrap text-xs text-muted">{formatMinutes(t.minutes)}</span>
        <span
          className={`hidden shrink-0 rounded-btn px-3.5 py-2 text-meta font-semibold sm:inline-block sm:min-w-24 sm:text-center ${urgent || t.level === "semaine" ? "bg-accent text-white" : "bg-surface-2 text-accent"}`}
        >
          {t.action}
        </span>
        <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-muted sm:hidden" />
      </Link>
    </li>
  );
}

/**
 * Accueil (audit 360°, v0.891) : l'état du restaurant en moins de 10 secondes. Dans l'ordre : « En bref », les chiffres
 * clés, la journée, puis « À faire » (v0.448), les tâches de la direction rangées par importance (src/lib/home/todo.ts), avec « J'ai 15 min / 30 min / 1 h / Tout ». « Mes modules » devient une rangée de
 * tuiles en bas (nombre de tâches par module) ; la direction coche ses modules dans « Gérer mes modules ».
 */
export function PacksHome({
  ctx,
  firstName,
  packs,
  hiddenNotice,
  todo,
  time,
  longDay,
  canManage = false,
  manageOpen = false,
  central = true,
  briefing = null,
  figures = null,
  setup = null,
  setupFirst = false,
  hidden = new Set(),
  display = null,
  displayOpen = false,
  placeName = null,
  administratifHref = null,
}: {
  ctx: AccessContext;
  firstName: string;
  packs: readonly PackCode[];
  hiddenNotice: boolean;
  todo: HomeTodo;
  time: number | null;
  longDay: string;
  /** Peut changer les modules du compte (droit et tous les établissements). */
  canManage?: boolean;
  manageOpen?: boolean;
  central?: boolean;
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
}) {
  // Audit design D-01 (v0.751) : même ordre que les onglets du haut et le menu (HACCP, RH, Achats, Finance, Marketing).
  const mine = PACKS.filter((p) => packs.includes(p.code)).sort(
    (a, b) => NAV_ORDER.indexOf(a.code) - NAV_ORDER.indexOf(b.code),
  );
  const { shown, hidden: later, hiddenUrgent } = fitInTime(todo.tasks, time);
  const minutes = totalMinutes(shown);
  const urgent = todo.tasks.some((t) => t.level === "urgent");
  const empty = emptyTodoMessage(todo.covered, todo.failed, !!setup);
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
            href={displayOpen ? "/" : "/?affichage=1#affichage"}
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
        <Card className="mb-6 scroll-mt-24" id="gerer-modules" data-packs-settings>
          <CardTitle
            hint="Cochez les modules à afficher."
            action={
              <Link
                href="/"
                className="inline-flex min-h-11 items-center text-meta font-semibold text-accent sm:min-h-8"
              >
                Fermer
              </Link>
            }
          >
            Modules de votre compte
          </CardTitle>
          <ActionForm
            action={saveModulePacksAction}
            hidden={{ packsVus: packs.join(",") }}
            submit="Enregistrer les modules"
            buttonClass={buttonClass("primary", "md")}
            className="flex flex-wrap items-center gap-x-4 gap-y-3 space-y-0 [&>div:last-child]:basis-full"
          >
            <div className="grid w-full basis-full gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              {PACK_CODES.map((c) => {
                const p = PACKS.find((x) => x.code === c)!;
                const I = PACK_ICON[c];
                return (
                  <label
                    key={c}
                    style={toneStyle(c)}
                    className="group/opt flex cursor-pointer items-center gap-3 rounded-2xl border border-border bg-surface p-3 transition-colors hover:border-[var(--tone)] has-[:checked]:border-[var(--tone)] has-[:checked]:bg-[var(--tone-soft)]/50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--tone)] has-[:focus-visible]:ring-offset-2"
                  >
                    <input
                      type="checkbox"
                      name="packs"
                      value={c}
                      defaultChecked={packs.includes(c)}
                      className="peer sr-only"
                    />
                    <span
                      aria-hidden
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--tone-soft)] text-[var(--tone)]"
                    >
                      <I className="h-[18px] w-[18px]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-fg">{p.label}</span>
                      <span className="block text-xs text-muted group-has-[:checked]/opt:hidden">Masqué</span>
                      <span className="hidden text-xs font-medium text-[var(--tone)] group-has-[:checked]/opt:block">
                        Affiché
                      </span>
                    </span>
                    <span
                      aria-hidden
                      className="grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 border-border text-white peer-checked:border-[var(--tone)] peer-checked:bg-[var(--tone)]"
                    >
                      <Check className="h-3.5 w-3.5" strokeWidth={3} />
                    </span>
                  </label>
                );
              })}
            </div>
            <p className="min-w-0 flex-1 basis-64 text-xs leading-relaxed text-muted">
              Un module retiré garde ses données.
            </p>
          </ActionForm>
        </Card>
      )}
      {hiddenNotice && (
        <div className="mb-6">
          <Alert tone="info" title="Cette page n'est pas disponible pour l'instant.">
            Elle fait partie d&apos;un module qui n&apos;est pas activé sur ce compte.
          </Alert>
        </div>
      )}
      {/* Un produit rappelé ou un relevé en retard passe avant la mise en place d'un compte neuf. */}
      {setupFirst && !urgent && setup}
      {figures}
      {setupFirst && urgent && <div className="mt-6">{setup}</div>}
      {briefing}
      <div className="grid items-start gap-x-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-labelledby="a-faire" className="min-w-0">
          <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:items-end lg:justify-between" data-home-todo-head>
            <div className="min-w-0">
              <h2 id="a-faire" className="scroll-mt-24 text-lead font-semibold text-fg">
                À faire
              </h2>
              {todo.tasks.length > 0 && (
                <p className="text-meta text-muted" data-home-todo-total>
                  {time === null
                    ? `${plural(todo.tasks.length, "tâche")} · environ ${formatMinutes(minutes)}`
                    : `${shown.length > 1 ? `Les ${shown.length} tâches les plus importantes` : "La tâche la plus importante"} · ${formatMinutes(minutes)}`}
                  {todo.tasks.length > 1 && (
                    <span className="max-sm:hidden" data-home-moment={todo.moment.code}>
                      {" "}
                      · {todo.moment.label}
                    </span>
                  )}
                </p>
              )}
              {todo.sites.total > todo.sites.read && (
                <p className="mt-0.5 text-meta text-muted" data-home-todo-sites>
                  {todo.sites.read} établissements sur {todo.sites.total} lus ici. Les pages des modules montrent tous
                  les établissements.
                </p>
              )}
            </div>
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
                    href={timeHref(c.minutes)}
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
          {todo.tasks.length === 0 ? (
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
              </div>
            </div>
          ) : (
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
                        <ul className="mt-2 space-y-2">
                          {rest.map((t) => (
                            <TaskRow key={t.key} t={t} />
                          ))}
                        </ul>
                      </details>
                    )}
                  </section>
                );
              })}
              {later > 0 && (
                <Link
                  href="/"
                  className="block rounded-2xl bg-surface-2 p-3.5 text-center text-meta text-muted hover:text-fg"
                  data-home-todo-more
                >
                  {laterText(later, hiddenUrgent)}
                </Link>
              )}
            </div>
          )}
        </section>
        <div className="min-w-0 xl:-mt-8" data-home-side>
          {/* Téléphone : après les tâches ; grand écran : à droite, où la place était vide sous les modules. */}
          {!setupFirst && setup && <div className="mt-8">{setup}</div>}
          {!hidden.has("pages") && <RecentPagesStrip />}
          {!hidden.has("modules") && (
            <>
              <div className="mt-8 flex items-baseline justify-between gap-3">
                <h2 className="text-lead font-semibold text-fg">Mes modules</h2>
                {canManage &&
                  (manageOpen ? (
                    <Link href="/" className="inline-flex min-h-8 items-center text-meta font-semibold text-accent">
                      Fermer
                    </Link>
                  ) : (
                    <Link
                      href="/?modules=1#gerer-modules"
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
                  mine.length + (administratifHref ? 1 : 0) < 6 &&
                    "md:max-xl:grid-cols-[repeat(auto-fit,minmax(min(9rem,100%),1fr))]",
                )}
                data-packs-home
              >
                {mine.map((p) => {
                  const I = PACK_ICON[p.code];
                  // Restaurants (v0.235) : sans les écrans réservés à l'administration ALTAIR (tableau de bord Achats, stock, factures).
                  const links = p.shortcuts.filter(
                    (x) => hasPermission(ctx, x.permission) && (central || !isCentralPurchasingPath(x.href)),
                  );
                  const main = links.find((x) => x.href === p.dashboard) ?? links[0];
                  const n = todo.byModule[p.code] ?? 0;
                  const body = (
                    <>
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
                    </>
                  );
                  return main ? (
                    <Link
                      key={p.code}
                      href={main.href}
                      data-pack={p.code}
                      style={toneStyle(p.code)}
                      className={MODULE_TILE}
                    >
                      {body}
                    </Link>
                  ) : (
                    <span
                      key={p.code}
                      data-pack={p.code}
                      style={toneStyle(p.code)}
                      className="flex min-h-14 flex-wrap items-center gap-x-2.5 rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-meta font-semibold text-muted"
                    >
                      {body}
                      <span className="basis-full text-xs font-normal">Pas inclus dans votre accès</span>
                    </span>
                  );
                })}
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
            </>
          )}
        </div>
      </div>
    </>
  );
}
