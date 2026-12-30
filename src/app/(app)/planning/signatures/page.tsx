import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { periodBounds, periodLabel } from "@/lib/services/team/planning-signatures-commun";
import { signatureAutoSetting } from "@/lib/services/team/planning-signatures-auto";
import { signatureCandidates, type SignatureState } from "@/lib/services/team/planning-signatures";
import { addDays, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { PeriodNav } from "@/components/ui/period-nav";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import { EmptyState, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { deNom } from "@/lib/format/lieu";
import { loadScope } from "../../scope-data";
import { leaverSheets } from "@/lib/services/team/papiers-depart";
import { sendForSignatureAction, setSignatureAutoAction } from "./actions";
import { SalariesPartis } from "./salaries-partis";
import { isCalendarDay } from "@/lib/format/date-heure";

export const metadata: Metadata = { title: "Envoyer à signer" };

const isDate = (v: unknown): v is string => typeof v === "string" && isCalendarDay(v);
const at = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
const short = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const pill = "inline-block rounded-full px-2 py-0.5 text-xs font-semibold";
function StateBadge({ st, reason }: { st: SignatureState; reason: string | null }) {
  if (reason) return <span className={cn(pill, "bg-ko-soft text-ko")}>{reason}</span>;
  if (st.status === "signe")
    return (
      <span className={cn(pill, "bg-ok-soft text-ok")} title={st.signedAt ? `Signé le ${at(st.signedAt)}` : undefined}>
        {st.via === "mois" ? "déjà signé (mois)" : "déjà signé"}
      </span>
    );
  if (st.status === "a_resigner")
    return (
      <span className={cn(pill, "bg-ko-soft text-ko")} title="Planning modifié après la signature">
        à re-signer
      </span>
    );
  if (st.status === "envoye")
    return (
      <span
        className={cn(pill, "bg-wait-tint text-wait-ink")}
        title={st.sentAt ? `Envoyé le ${at(st.sentAt)}` : undefined}
      >
        à signer · envoyé
      </span>
    );
  return <span className={cn(pill, "bg-surface-3 text-muted")}>nouveau</span>;
}

/**
 * Envoyer à signer (v0.272, maquette validée le 08/12) : une semaine (lundi → dimanche) ou un mois (1er → fin du mois).
 * Chaque salarié coché reçoit un e-mail avec le lien pour signer ses horaires dans Mon planning.
 */
export default async function SendSignaturePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est)
    return (
      <>
        <PageHeader eyebrow="RH & Planning" title="Envoyer à signer" />
        <EmptyState title="Aucun établissement" />
      </>
    );
  const today = todayParis();
  const period = sp.periode === "mois" ? "mois" : "semaine";
  // Par défaut : la semaine terminée (lundi dernier), ou le mois précédent.
  const fallback =
    period === "semaine"
      ? addDays(mondayOf(today), -7)
      : periodBounds("mois", addDays(`${today.slice(0, 7)}-01`, -1)).start;
  const {
    start,
    end,
    label,
    candidates: all,
  } = await signatureCandidates(s.ctx, est.id, period, isDate(sp.debut) ? sp.debut : fallback);
  // Une personne partie n'ouvre plus Mon planning : elle signe son relevé d'heures par e-mail, dans son propre bloc (tour 189).
  const gone = all.filter((c) => c.left && c.state.status !== "signe");
  const candidates = all.filter((c) => !gone.includes(c));
  const sheets = await leaverSheets(s.ctx, gone, end);
  const options: { start: string; label: string }[] = [];
  if (period === "semaine")
    for (let i = -8; i <= 2; i++) {
      const m = addDays(mondayOf(today), i * 7);
      options.push({ start: m, label: periodLabel("semaine", m, addDays(m, 6)) });
    }
  else
    for (let i = -6; i <= 1; i++) {
      const d = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1 + i, 1)).toISOString().slice(0, 10);
      const b = periodBounds("mois", d);
      options.push({ start: b.start, label: periodLabel("mois", b.start, b.end) });
    }
  if (!options.some((o) => o.start === start)) options.push({ start, label });
  options.sort((a, b) => b.start.localeCompare(a.start));
  const q = (p: string, d?: string) => `/planning/signatures?e=${est.id}&periode=${p}${d ? `&debut=${d}` : ""}`;
  const near = (n: -1 | 1) =>
    period === "semaine"
      ? addDays(start, 7 * n)
      : periodBounds("mois", n < 0 ? addDays(start, -1) : addDays(start, 32)).start;
  const toggle = (on: boolean) =>
    cn(
      "flex-1 rounded-xl border px-3 py-2.5 text-center",
      on
        ? "border-2 border-accent bg-accent/5 font-semibold text-fg"
        : "border-border bg-surface text-fg hover:bg-surface-2",
    );
  const auto = await signatureAutoSetting(s.ctx, est.id);
  const checkable = candidates.filter((c) => c.canSign && c.state.status !== "signe");
  return (
    <div className="max-w-2xl xl:max-w-5xl">
      <PageHeader
        eyebrow="RH & Planning"
        title="Envoyer à signer"
        description="Chaque salarié reçoit un e-mail avec un lien pour signer ses horaires dans Mon planning."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <EstablishmentPicker
              action="/planning/signatures"
              establishments={scope.establishments}
              selected={est.id}
              keep={{ periode: period }}
            />
            <Link
              href={`/planning?e=${est.id}&semaine=${period === "semaine" ? start : mondayOf(start)}`}
              className="text-sm text-muted hover:text-fg"
            >
              Voir au planning
            </Link>
          </div>
        }
      />
      {/* Grand écran : l'envoi automatique à côté de la liste, pas sous l'écran (C02-201). */}
      <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start xl:gap-8">
        <div>
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-muted">Période</p>
          <div className="mb-4 flex gap-2" data-period-toggle>
            <Link
              href={q("semaine")}
              className={toggle(period === "semaine")}
              aria-current={period === "semaine" ? "page" : undefined}
            >
              Une semaine<span className="block text-xs font-normal text-muted">lundi → dimanche</span>
            </Link>
            <Link
              href={q("mois")}
              className={toggle(period === "mois")}
              aria-current={period === "mois" ? "page" : undefined}
            >
              Un mois<span className="block text-xs font-normal text-muted">1er → fin du mois</span>
            </Link>
          </div>
          {/* Une ligne au lieu de onze boutons : la liste des salariés arrivait sous l'écran (C02-159). */}
          <form method="get" action="/planning/signatures" className="mb-5" data-period-pick>
            <input type="hidden" name="e" value={est.id} />
            <input type="hidden" name="periode" value={period} />
            <PeriodNav prev={q(period, near(-1))} next={q(period, near(1))} unit={period}>
              <Select
                key={start}
                name="debut"
                defaultValue={start}
                aria-label={period === "semaine" ? "Semaine" : "Mois"}
                className="h-10 w-full"
              >
                {options.map((o) => (
                  <option key={o.start} value={o.start}>
                    {period === "semaine"
                      ? `Du ${short(o.start)} au ${short(addDays(o.start, 6))}/${addDays(o.start, 6).slice(0, 4)}`
                      : o.label.charAt(0).toUpperCase() + o.label.slice(1)}
                  </option>
                ))}
              </Select>
            </PeriodNav>
            <SubmitOnChange />
            <button type="submit" className={buttonClass("secondary", "sm") + " mt-2"}>
              Afficher
            </button>
          </form>
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-muted">
            Salariés (ceux qui ont travaillé sur la période)
          </p>
          {!candidates.length ? (
            gone.length ? (
              <p className="text-sm text-muted">Toutes les personnes de cette période ont quitté l&apos;équipe.</p>
            ) : (
              <EmptyState title="Personne au planning sur cette période">
                Choisissez une autre {period === "semaine" ? "semaine" : "période"}.
              </EmptyState>
            )
          ) : (
            <ActionForm
              key={period + start}
              action={sendForSignatureAction}
              uneFois
              hidden={{ establishmentId: est.id, periode: period, debut: start }}
              submit={checkable.length ? "Envoyer à signer aux salariés cochés" : null}
              pending="Envoi…"
              className="space-y-4"
              buttonClass="inline-flex h-11 w-full items-center justify-center rounded-xl bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
            >
              <ul
                className="divide-y divide-border rounded-xl border border-border bg-surface"
                data-signature-candidates
              >
                {candidates.map((c) => {
                  const can = c.canSign && c.state.status !== "signe";
                  return (
                    <li key={c.id} className="flex flex-wrap items-center justify-end">
                      <label
                        className={cn(
                          "flex min-w-0 flex-1 basis-52 flex-wrap items-center gap-3 px-3 py-2.5 text-sm",
                          can ? "cursor-pointer" : "opacity-80",
                        )}
                      >
                        <input
                          type="checkbox"
                          name="employee"
                          value={c.id}
                          defaultChecked={can}
                          disabled={!can}
                          className="h-4 w-4 accent-[var(--accent)]"
                        />
                        <span className="min-w-0 flex-1 basis-40 font-medium text-fg">
                          {c.name}
                          {c.email && (
                            <span className="block break-words text-xs font-normal text-muted">{c.email}</span>
                          )}
                        </span>
                        <StateBadge st={c.state} reason={c.reason} />
                      </label>
                      {/* Ce qui bloque se règle sur sa fiche : la page le disait sans y mener (C02-307). */}
                      {c.accessToFix && (
                        <Link
                          href={`/equipe/${c.id}?onglet=acces`}
                          className={buttonClass("secondary", "sm") + " my-2 mr-3"}
                          aria-label={`Régler l'accès ${deNom(c.name)}`}
                        >
                          Régler l&apos;accès
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
              {/* Sans adresse e-mail, le bouton annonçait à tort « Tout le monde a signé » (C02-160). */}
              {!checkable.length && (
                <p className="text-sm text-muted" data-signature-none>
                  {candidates.every((c) => c.state.status === "signe")
                    ? "Tout le monde a signé."
                    : "Aucun envoi possible pour l'instant : réglez l'accès des salariés signalés en rouge."}
                </p>
              )}
            </ActionForm>
          )}
          <SalariesPartis sheets={sheets} />
        </div>
        <div>
          <section className="mt-6 rounded-tile border border-border bg-surface p-4 xl:mt-0" data-signature-auto>
            <p className="text-sm font-semibold text-fg">Envoi automatique</p>
            <p className="mb-3 text-xs text-muted">
              Chaque salarié qui a travaillé reçoit l&apos;e-mail sans que vous ayez à cliquer. Ceux qui ont déjà signé
              ne sont pas relancés.
            </p>
            <ActionForm
              action={setSignatureAutoAction}
              hidden={{ establishmentId: est.id }}
              submit="Enregistrer"
              pending="Enregistrement…"
              className="space-y-3"
              buttonClass="inline-flex h-10 items-center justify-center rounded-xl border border-border bg-surface px-4 text-sm font-semibold text-fg hover:bg-surface-2"
            >
              <div className="space-y-2 text-sm">
                {(
                  [
                    ["aucun", "Non, j'envoie à la main", null],
                    ["semaine", "Chaque semaine", "le lundi à 9 h, la semaine passée"],
                    ["mois", "Une fois par mois", "le 1er à 9 h, le mois passé"],
                  ] as const
                ).map(([v, l, h]) => (
                  <label key={v} className="flex cursor-pointer items-center gap-2">
                    <input
                      type="radio"
                      name="mode"
                      value={v}
                      defaultChecked={(auto ?? "aucun") === v}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    <span className="font-medium text-fg">
                      {l}
                      {h && <span className="block text-xs font-normal text-muted">{h}</span>}
                    </span>
                  </label>
                ))}
              </div>
            </ActionForm>
          </section>
          <p className="mt-3 text-xs text-muted">
            Si le planning de la période change après la signature, la signature est à refaire (« à re-signer »). Une
            semaine est aussi couverte par la signature du mois qui la contient.
          </p>
        </div>
      </div>
    </div>
  );
}
