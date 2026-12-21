import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import Link from "next/link";
import { Camera, ChevronLeft, ChevronRight, FileDown, PenLine } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import {
  PRESENCE_VIEWS,
  PROOF_LABELS,
  isPresenceView,
  presencePeriodLabel,
  presenceSheet,
  shiftAnchor,
  type PresenceDay,
  type PresencePunch,
  type PresenceProof,
  type PresenceRow,
  type PresenceSignature,
  type PresenceView,
} from "@/lib/services/team/presence-sheet";
import { absenceLabel, fmtHours, mondayOf } from "@/lib/team/planning";
import { gridStyle } from "@/lib/team/planning-month-pdf";
import { todayParis } from "@/lib/web/scope";
import { Card, EmptyState, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { pluriel } from "@/lib/format/pluriel";
import { isCalendarDay } from "@/lib/format/date-heure";

export const metadata: Metadata = { title: "RH · Feuille de présence" };

const WD = ["D", "L", "M", "M", "J", "V", "S"];
const WD_LONG = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
const wd = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const pill = "inline-flex h-8 items-center rounded-full border px-4 text-sm font-semibold";
const navBtn =
  "inline-flex h-9 w-9 items-center justify-center rounded-full border border-border bg-surface text-fg hover:bg-surface-2";

/** Couleur de la preuve du jour (pastille). */
const PROOF_DOT: Record<PresenceProof, string> = {
  emarge: "bg-ok",
  pointe: "bg-accent",
  valide: "bg-accent",
  absent: "bg-ko-bright",
  manquant: "bg-ko-bright",
  a_venir: "bg-stone",
  absence: "",
  aucun: "",
};
const SIGN_TONE = (s: PresenceSignature["status"]) =>
  s === "signe"
    ? "text-ok"
    : s === "aucun"
      ? "text-muted"
      : s === "partiel" || s === "envoye"
        ? "text-rust"
        : "text-ko-bright";
const SOURCE: Record<string, string> = {
  manuel: "saisi par le responsable",
  telephone: "téléphone",
  qr: "QR code",
  hors_ligne: "hors ligne",
};
const pngUrl = (png: Uint8Array) => `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
const stamp = (d: Date) =>
  new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);

/**
 * RH › Feuille de présence (v0.333, demande de Jonas du 11/12/2026) : mois par mois, avec le détail d'une semaine ou
 * d'un jour. Prévu, pointé, heures réalisées et preuves (photo et signature de la borne, signature du planning).
 */
export default async function RhPresencePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const today = todayParis();
  const view: PresenceView = isPresenceView(sp.vue) ? sp.vue : "mois";
  const anchor = typeof sp.d === "string" && isCalendarDay(sp.d) ? sp.d : today;
  const sheet = await presenceSheet(s.ctx, est.id, view, anchor);
  const href = (v: PresenceView, d: string) => `/rh/presence?e=${est.id}&vue=${v}&d=${d}`;
  const label = presencePeriodLabel(view, sheet.start, sheet.end);
  const pdf = `/rh/presence/pdf?e=${est.id}&vue=${view}&d=${sheet.start}`;
  const totals = sheet.rows.reduce(
    (t, r) => ({
      planned: t.planned + r.plannedMin,
      worked: t.worked + r.workedMin,
      emarged: t.emarged + r.daysEmarged,
      missing: t.missing + r.daysMissing,
      signed: t.signed + (r.signature.status === "signe" ? 1 : 0),
    }),
    { planned: 0, worked: 0, emarged: 0, missing: 0, signed: 0 },
  );

  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="presence"
      title="Feuille de présence"
      description="Qui était présent, quand, et la preuve : pointage avec photo et signature sur la borne, puis signature du planning par le salarié. À montrer en cas de contrôle URSSAF."
    >
      <div className="mb-4 flex flex-wrap items-center gap-2" data-presence-toolbar>
        <div className="flex gap-1.5" role="tablist" aria-label="Vue">
          {PRESENCE_VIEWS.map((v) => (
            <Link
              key={v.key}
              href={href(
                v.key,
                view === "mois" && v.key !== "mois" && anchor.slice(0, 7) !== today.slice(0, 7) ? sheet.start : anchor,
              )}
              role="tab"
              aria-selected={v.key === view}
              className={cn(
                pill,
                v.key === view
                  ? "border-accent bg-accent text-white"
                  : "border-border bg-surface text-fg hover:bg-surface-2",
              )}
            >
              {v.label}
            </Link>
          ))}
        </div>
        <div className="ml-1 flex items-center gap-1.5">
          <Link
            href={href(view, shiftAnchor(view, anchor, -1))}
            scroll={false}
            className={navBtn}
            aria-label="Période précédente"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </Link>
          <span className="min-w-[10rem] text-center text-sm font-semibold first-letter:uppercase" data-presence-period>
            {label}
          </span>
          <Link
            href={href(view, shiftAnchor(view, anchor, 1))}
            scroll={false}
            className={navBtn}
            aria-label="Période suivante"
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
        {(today < sheet.start || today > sheet.end) && (
          <Link href={href(view, today)} className="text-sm font-medium text-accent hover:underline">
            Aujourd&apos;hui
          </Link>
        )}
        <a
          href={pdf}
          target="_blank"
          rel="noopener"
          className={cn(pill, "ml-auto gap-2 border-border bg-surface text-fg hover:bg-surface-2")}
          data-presence-pdf
        >
          <FileDown className="h-4 w-4" aria-hidden />
          PDF pour un contrôle
        </a>
      </div>

      {!sheet.rows.length ? (
        <EmptyState title="Rien sur cette période">Aucun shift prévu, aucune absence ni aucun pointage.</EmptyState>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-5" data-presence-kpis>
            {[
              ["Heures prévues", fmtHours(totals.planned)],
              ["Heures réalisées", fmtHours(totals.worked)],
              ["Jours émargés", String(totals.emarged)],
              ["Prévus sans pointage", String(totals.missing)],
              ["Planning signé", `${totals.signed} / ${sheet.rows.length}`],
            ].map(([k, v]) => (
              <Card key={k} className="!p-3">
                <p className="text-xs text-muted">{k}</p>
                <p className="num text-lg font-semibold">{v}</p>
              </Card>
            ))}
          </div>
          {view === "mois" && (
            <MonthTable
              rows={sheet.rows}
              dates={sheet.dates}
              today={sheet.today}
              dayHref={(d) => href("jour", d)}
              weekHref={(d) => href("semaine", d)}
            />
          )}
          {view === "semaine" && (
            <WeekTable
              rows={sheet.rows}
              dates={sheet.dates}
              dayHref={(d) => href("jour", d)}
              proof={sheet.canSeeProof}
            />
          )}
          {view === "jour" && <DayTable rows={sheet.rows} date={sheet.start} proof={sheet.canSeeProof} />}
          <Legend />
        </>
      )}
      <p className="mt-3 text-xs text-muted">
        Heures réalisées : validées à l&apos;émargement, sinon calculées sur les pointages. Photos et signatures de la
        borne : visibles des responsables, effacées après 31 jours ; les heures pointées et la signature du planning
        (date, heure, adresse IP, empreinte des horaires) restent.{" "}
        <Link href={`/pointeuse/emargement?e=${est.id}`} className="text-accent hover:underline">
          Émargement
        </Link>{" "}
        ·{" "}
        <Link href={`/planning?e=${est.id}`} className="text-accent hover:underline">
          Envoyer le planning à signer
        </Link>
      </p>
    </RhShell>
  );
}

function SignatureCell({ sig }: { sig: PresenceSignature }) {
  return (
    <div className="flex flex-col items-start gap-0.5" data-presence-signature={sig.status}>
      {sig.png && sig.status === "signe" && (
        <Img src={pngUrl(sig.png)} alt="Signature du salarié" className="h-7 w-auto max-w-[80px] object-contain" />
      )}
      <div className="leading-tight">
        <p className={cn("text-xs font-semibold", SIGN_TONE(sig.status))}>{sig.label}</p>
        {(sig.signedAt || sig.detail) && (
          <p className="text-xs text-muted">
            {[sig.signedAt ? `le ${stamp(sig.signedAt)}` : "", sig.status === "partiel" ? sig.detail : ""]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
      </div>
    </div>
  );
}

/** Case d'un jour (vue mois) : heures réalisées, sinon prévues en gris, code d'absence, pastille de preuve. */
function MonthCell({ d }: { d: PresenceDay }) {
  if (d.absences.length && !d.planned.length && !d.punches.length) {
    const g = gridStyle(d.absences[0]!.kind === "repos_hebdo" ? "rest" : d.absences[0]!.kind);
    return (
      <span
        className="block rounded px-0.5 py-1 text-center text-xs font-bold"
        style={{ background: g.bg, color: g.fg }}
        title={d.absences.map((a) => absenceLabel(a.kind)).join(", ")}
      >
        {g.code}
      </span>
    );
  }
  if (d.proof === "aucun") return null;
  const text = d.workedMin != null ? fmtHours(d.workedMin) : fmtHours(d.plannedMin);
  return (
    <span className="relative block py-1 text-center text-xs" title={PROOF_LABELS[d.proof]}>
      <span
        className={cn(
          d.workedMin != null ? "font-semibold text-fg" : "text-muted",
          d.proof === "absent" && "line-through",
        )}
      >
        {text}
      </span>
      {PROOF_DOT[d.proof] && (
        <span className={cn("absolute right-0 top-0 h-1.5 w-1.5 rounded-full", PROOF_DOT[d.proof])} aria-hidden />
      )}
    </span>
  );
}

function MonthTable({
  rows,
  dates,
  today,
  dayHref,
  weekHref,
}: {
  rows: PresenceRow[];
  dates: string[];
  today: string;
  dayHref: (d: string) => string;
  weekHref: (d: string) => string;
}) {
  const mondays = [...new Set(dates.map((d) => mondayOf(d)))];
  return (
    <Card className="!p-0 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm" data-presence-month>
          <thead>
            <tr className="bg-surface-2/70 text-xs text-muted">
              <th className="sticky left-0 z-10 bg-surface-2 px-3 py-1 text-left font-semibold">Semaine</th>
              <th colSpan={2} className="border-l border-border" />
              {mondays.map((m) => {
                const n = dates.filter((d) => mondayOf(d) === m).length;
                return (
                  <th key={m} colSpan={n} className="border-l border-border px-1 py-1 font-semibold">
                    <Link href={weekHref(m)} className="hover:text-accent hover:underline">
                      du {m.slice(8, 10)}/{m.slice(5, 7)}
                    </Link>
                  </th>
                );
              })}
            </tr>
            <tr className="text-xs text-muted">
              <th className="sticky left-0 z-10 min-w-[8.5rem] border-b border-border bg-surface px-3 py-1.5 text-left font-semibold">
                Salarié
              </th>
              <th
                className="border-b border-l border-border px-2 text-right font-semibold"
                title="Heures réalisées, heures prévues, jours émargés (photo + signature) sur jours de présence"
              >
                Réalisé
              </th>
              <th className="min-w-[9rem] border-b border-border px-2 text-left font-semibold">
                Signature du planning
              </th>
              {dates.map((d) => (
                <th
                  key={d}
                  className={cn(
                    // Audit RH du 21/12 (RH-14) : au doigt, chaque jour fait au moins 44 px (le tableau défile).
                    "min-w-[2.15rem] border-b border-l border-border px-0.5 py-1 text-center font-semibold [@media(pointer:coarse)]:min-w-[2.75rem]",
                    (wd(d) === 0 || wd(d) === 6) && "bg-surface-2/60",
                    d === today && "text-accent",
                  )}
                >
                  <Link
                    href={dayHref(d)}
                    className="block hover:text-accent [@media(pointer:coarse)]:py-1.5"
                    title={`Voir le ${d.slice(8, 10)}/${d.slice(5, 7)}`}
                  >
                    {WD[wd(d)]}
                    <br />
                    {Number(d.slice(8, 10))}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.employee.id} className="border-b border-border/70" data-presence-row={r.employee.name}>
                <td className="sticky left-0 z-10 border-b border-border/70 bg-surface px-3 py-1.5">
                  <Link href={`/equipe/${r.employee.id}`} className="font-medium hover:underline">
                    {r.employee.name}
                  </Link>
                  <p className="text-xs text-muted">{r.employee.team}</p>
                </td>
                <td className="num whitespace-nowrap border-b border-l border-border/70 px-2 text-right text-xs leading-tight">
                  <p className="font-semibold">{fmtHours(r.workedMin)}</p>
                  <p className="text-xs text-muted">prévu {fmtHours(r.plannedMin)}</p>
                  <p
                    className={cn("text-xs", r.daysMissing ? "font-semibold text-ko-bright" : "text-muted")}
                    title={r.daysMissing ? `${pluriel(r.daysMissing, "jour prévu")} sans pointage` : undefined}
                  >
                    émargé {r.daysEmarged}/{r.daysPresent} j
                  </p>
                </td>
                <td className="border-b border-border/70 px-2 py-1">
                  <SignatureCell sig={r.signature} />
                </td>
                {r.days.map((d) => (
                  <td
                    key={d.date}
                    className={cn(
                      "border-b border-l border-border/70 px-0.5",
                      (wd(d.date) === 0 || wd(d.date) === 6) && "bg-surface-2/40",
                    )}
                  >
                    <MonthCell d={d} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function ProofIcons({ p, proof }: { p: PresencePunch | null; proof: boolean }) {
  if (!p) return null;
  const cls = "inline-flex h-5 w-5 items-center justify-center rounded text-ok hover:bg-surface-2";
  return (
    <span className="ml-1 inline-flex gap-0.5 align-middle">
      {p.photo &&
        (proof ? (
          <a href={`/pointeuse/photo/${p.id}`} target="_blank" rel="noopener" className={cls} title="Voir la photo">
            <Camera className="h-3.5 w-3.5" aria-label="Photo" />
          </a>
        ) : (
          <Camera className="h-3.5 w-3.5 text-ok" aria-label="Photo prise" />
        ))}
      {p.signature &&
        (proof ? (
          <a
            href={`/pointeuse/signature/${p.id}`}
            target="_blank"
            rel="noopener"
            className={cls}
            title="Voir la signature"
          >
            <PenLine className="h-3.5 w-3.5" aria-label="Signature" />
          </a>
        ) : (
          <PenLine className="h-3.5 w-3.5 text-ok" aria-label="Signature tracée" />
        ))}
    </span>
  );
}

function WeekTable({
  rows,
  dates,
  dayHref,
  proof,
}: {
  rows: PresenceRow[];
  dates: string[];
  dayHref: (d: string) => string;
  proof: boolean;
}) {
  return (
    <Card className="!p-0 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm" data-presence-week>
          <thead>
            <tr className="text-xs text-muted">
              <th className="sticky left-0 z-10 min-w-[9rem] border-b border-border bg-surface-2 px-3 py-2 text-left font-semibold">
                Salarié
              </th>
              <th className="border-b border-l border-border bg-surface-2/70 px-2 text-right font-semibold">Réalisé</th>
              <th className="min-w-[9rem] border-b border-border bg-surface-2/70 px-2 text-left font-semibold">
                Signature de la semaine
              </th>
              {dates.map((d) => (
                <th
                  key={d}
                  className="min-w-[6.6rem] border-b border-l border-border bg-surface-2/70 px-2 py-2 text-left font-semibold"
                >
                  <Link href={dayHref(d)} className="hover:text-accent hover:underline">
                    {WD_LONG[wd(d)]!.slice(0, 3)}. {d.slice(8, 10)}/{d.slice(5, 7)}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.employee.id} data-presence-row={r.employee.name}>
                <td className="sticky left-0 z-10 border-b border-border/70 bg-surface px-3 py-2 align-top">
                  <p className="font-medium">{r.employee.name}</p>
                  <p className="text-xs text-muted">{r.employee.team}</p>
                </td>
                <td className="num border-b border-l border-border/70 px-2 py-2 text-right align-top text-xs font-semibold">
                  {fmtHours(r.workedMin)}
                  <p className="font-normal text-muted">prévu {fmtHours(r.plannedMin)}</p>
                </td>
                <td className="border-b border-border/70 px-2 py-2 align-top">
                  <SignatureCell sig={r.signature} />
                </td>
                {r.days.map((d) => (
                  <td key={d.date} className="border-b border-l border-border/70 px-2 py-2 align-top text-xs">
                    {d.planned.length > 0 && (
                      <p className="whitespace-nowrap text-muted" title="Prévu au planning">
                        {d.planned.map((x) => `${x.start}–${x.end}`).join(" / ")}
                      </p>
                    )}
                    {d.absences.map((a, i) => (
                      <p key={i} className="font-semibold" style={{ color: gridStyle(a.kind).fg }}>
                        {absenceLabel(a.kind)}
                        {a.part !== "journee" ? " (½ j)" : ""}
                      </p>
                    ))}
                    {(d.arrival || d.departure) && (
                      <>
                        <p className="mt-0.5 whitespace-nowrap">
                          <span className="text-muted">Arr.</span>{" "}
                          <span className="font-semibold">{d.arrival?.time ?? "?"}</span>
                          <ProofIcons p={d.arrival} proof={proof} />
                        </p>
                        <p className="whitespace-nowrap">
                          <span className="text-muted">Dép.</span>{" "}
                          <span className="font-semibold">{d.departure?.time ?? "…"}</span>
                          <ProofIcons p={d.departure} proof={proof} />
                        </p>
                      </>
                    )}
                    {d.workedMin != null && (
                      <p className="num font-semibold">
                        {fmtHours(d.workedMin)}
                        {d.validated ? <span className="ml-1 font-normal text-muted">validé</span> : null}
                      </p>
                    )}
                    {(d.proof === "manquant" || d.proof === "absent") && (
                      <p className="font-semibold text-ko-bright">{PROOF_LABELS[d.proof]}</p>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function DayTable({ rows, date, proof }: { rows: PresenceRow[]; date: string; proof: boolean }) {
  const thumb = (p: PresencePunch | null) => {
    if (!p) return <span className="text-muted">—</span>;
    return (
      <div className="flex items-center gap-2">
        <span className="num font-semibold">{p.time}</span>
        {proof && p.photo && (
          <a href={`/pointeuse/photo/${p.id}`} target="_blank" rel="noopener">
            <Img
              src={`/pointeuse/photo/${p.id}`}
              alt="Photo au pointage"
              className="h-10 w-10 rounded-md border border-border object-cover"
              loading="lazy"
            />
          </a>
        )}
        {proof && p.signature && (
          <a href={`/pointeuse/signature/${p.id}`} target="_blank" rel="noopener">
            <Img
              src={`/pointeuse/signature/${p.id}`}
              alt="Signature au pointage"
              className="h-10 w-20 rounded-md border border-border bg-white object-contain"
              loading="lazy"
            />
          </a>
        )}
        {!proof && (p.photo || p.signature) && <ProofIcons p={p} proof={false} />}
        {p.source !== "borne" && <span className="text-xs text-muted">({SOURCE[p.source] ?? p.source})</span>}
      </div>
    );
  };
  const shown = rows.filter((r) => r.days[0]!.proof !== "aucun");
  return (
    <Card>
      <table className={tableClass} data-presence-day={date}>
        <thead>
          <tr>
            <th>Salarié</th>
            <th>Prévu</th>
            <th>Arrivée</th>
            <th>Départ</th>
            <th className="!text-right">Pause</th>
            <th className="!text-right">Heures</th>
            <th>Preuve</th>
            <th>Signature du planning</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => {
            const d = r.days[0]!;
            return (
              <tr key={r.employee.id} data-presence-row={r.employee.name}>
                <td>
                  <p className="font-medium">{r.employee.name}</p>
                  <p className="text-xs text-muted">{r.employee.team}</p>
                </td>
                <td className="text-xs">
                  {d.planned.length
                    ? d.planned.map((x) => `${x.start}–${x.end}`).join(" / ")
                    : d.absences.map((a) => absenceLabel(a.kind)).join(", ") || "—"}
                </td>
                <td>{thumb(d.arrival)}</td>
                <td>{thumb(d.departure)}</td>
                <td className="num text-right text-xs">{d.breakMin != null ? `${d.breakMin} min` : "—"}</td>
                <td className="num text-right font-semibold">
                  {d.workedMin != null ? fmtHours(d.workedMin) : "—"}
                  {d.validated && <p className="text-xs font-normal text-muted">validé</p>}
                </td>
                <td className="text-xs">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 font-semibold",
                      d.proof === "emarge"
                        ? "text-ok"
                        : d.proof === "manquant" || d.proof === "absent"
                          ? "text-ko-bright"
                          : "text-fg",
                    )}
                  >
                    {PROOF_DOT[d.proof] && (
                      <span className={cn("h-2 w-2 rounded-full", PROOF_DOT[d.proof])} aria-hidden />
                    )}
                    {PROOF_LABELS[d.proof]}
                  </span>
                </td>
                <td>
                  <SignatureCell sig={r.signature} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

function Legend() {
  const items: [string, string][] = [
    ["bg-ok", "Émargé : photo + signature sur la borne"],
    ["bg-accent", "Pointé ou validé"],
    ["bg-ko-bright", "Prévu sans pointage, ou pas venu"],
    ["bg-stone", "À venir"],
  ];
  return (
    <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" data-presence-legend>
      {items.map(([c, t]) => (
        <span key={t} className="inline-flex items-center gap-1.5">
          <span className={cn("h-2 w-2 rounded-full", c)} aria-hidden />
          {t}
        </span>
      ))}
      <span>Chiffre en gras : heures réalisées · en gris : heures prévues.</span>
    </p>
  );
}
