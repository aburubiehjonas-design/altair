import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import {
  periodBounds,
  periodLabel,
  signatureAutoSetting,
  signatureCandidates,
  type SignatureState,
} from "@/lib/services/team/planning-signatures";
import { addDays, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { sendForSignatureAction, setSignatureAutoAction } from "./actions";
import { isCalendarDay } from "@/lib/format/date-heure";

export const metadata: Metadata = { title: "Envoyer à signer" };

const isDate = (v: unknown): v is string => typeof v === "string" && isCalendarDay(v);
const at = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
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
  const { start, label, candidates } = await signatureCandidates(
    s.ctx,
    est.id,
    period,
    isDate(sp.debut) ? sp.debut : fallback,
  );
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
    <div className="mx-auto max-w-xl">
      <Link
        href={`/planning?e=${est.id}&semaine=${period === "semaine" ? start : mondayOf(start)}`}
        className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-accent"
      >
        <ChevronLeft className="h-4 w-4" />
        Planning
      </Link>
      <PageHeader
        eyebrow={est.name}
        title="Envoyer à signer"
        description="Chaque salarié reçoit un e-mail avec un lien pour signer ses horaires dans Mon planning."
      />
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
      <p className="mb-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-muted">
        {period === "semaine" ? "Semaine" : "Mois"}
      </p>
      <div className="mb-5 flex flex-wrap gap-1.5" data-period-pick>
        {options.map((o) => (
          <Link
            key={o.start}
            href={q(period, o.start)}
            aria-current={o.start === start ? "page" : undefined}
            className={cn(
              "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation lg:h-8 first-letter:uppercase",
              o.start === start
                ? "border-accent/40 bg-accent-soft font-semibold text-accent"
                : "border-border bg-surface text-fg hover:bg-surface-2",
            )}
          >
            {o.label}
          </Link>
        ))}
      </div>
      <p className="mb-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-muted">
        Salariés (ceux qui ont travaillé sur la période)
      </p>
      {!candidates.length ? (
        <EmptyState title="Personne au planning sur cette période">
          Choisissez une autre {period === "semaine" ? "semaine" : "période"}.
        </EmptyState>
      ) : (
        <ActionForm
          key={period + start}
          action={sendForSignatureAction}
          hidden={{ establishmentId: est.id, periode: period, debut: start }}
          submit={checkable.length ? "Envoyer à signer aux salariés cochés" : "Tout le monde a signé"}
          pending="Envoi…"
          className="space-y-4"
          buttonClass="inline-flex h-11 w-full items-center justify-center rounded-xl bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
        >
          <ul className="divide-y divide-border rounded-xl border border-border bg-surface" data-signature-candidates>
            {candidates.map((c) => {
              const can = c.canSign && c.state.status !== "signe";
              return (
                <li key={c.id}>
                  <label
                    className={cn(
                      "flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm",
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
                    <span className="min-w-32 flex-1 font-medium text-fg">
                      {c.name}
                      {c.email && (
                        <span className="block break-words text-xs font-normal text-muted sm:ml-2 sm:inline">
                          {c.email}
                        </span>
                      )}
                    </span>
                    <StateBadge st={c.state} reason={c.reason} />
                  </label>
                </li>
              );
            })}
          </ul>
        </ActionForm>
      )}
      <section className="mt-6 rounded-tile border border-border bg-surface p-4" data-signature-auto>
        <p className="text-sm font-semibold text-fg">Envoi automatique</p>
        <p className="mb-3 text-xs text-muted">
          Chaque salarié qui a travaillé reçoit l&apos;e-mail sans que vous ayez à cliquer. Ceux qui ont déjà signé ne
          sont pas relancés.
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
                <span className="font-medium text-fg">{l}</span>
                {h && <span className="text-xs text-muted">{h}</span>}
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
  );
}
