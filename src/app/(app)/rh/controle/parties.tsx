/** Parties de la page Contrôle URSSAF (découpée au tour 128 de l'audit 360°, chantier 12). */
import { PhoneTable } from "@/components/ui/phone-table";
import Link from "next/link";
import { Download } from "lucide-react";
import { SHARE_DURATIONS } from "@/lib/services/compliance/compliance-share";
import { listRhShares, type rhInspectionCheck } from "@/lib/services/team/rh-inspection";
import {
  PACK_INSPECTORS,
  PACK_PIECES,
  PIECE_STATUS_LABEL,
  type PackInspector,
  type PieceStatus,
} from "@/lib/team/inspection-pack";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { RevokeRhShare } from "./share-form";

export const PERIODS = [
  { n: 1, label: "Ce mois" },
  { n: 3, label: "3 mois" },
  { n: 6, label: "6 mois" },
  { n: 12, label: "12 mois" },
] as const;

const DURATION: Record<number, string> = { 1: "1 h", 4: "4 h", 24: "24 h", 72: "3 jours" };
const STATE = { actif: "Actif", expire: "Expiré", revoque: "Coupé", sans_auteur: "Ne s'ouvre plus" } as const;
const pill =
  "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation lg:h-8";
const DOT: Record<PieceStatus, string> = {
  ok: "bg-ok",
  alerte: "bg-wait-3",
  manquant: "bg-ko-bright",
  reserve: "bg-stone",
  na: "bg-transparent border border-border",
};
const DT = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
const dt = (d: Date) => DT.format(d);

/** Durées proposées pour le lien du contrôleur. */
export const DUREES_DU_LIEN = SHARE_DURATIONS.map((h) => ({ hours: h, label: DURATION[h]! }));

type Controle = Awaited<ReturnType<typeof rhInspectionCheck>>;
type Piece = (typeof PACK_PIECES)[number];

/** Organisme et période. */
export function Choix({ est, inspector, n }: { est: string; inspector: PackInspector; n: number }) {
  const href = (o: string, p: number) => `/rh/controle?e=${est}&org=${o}&p=${p}`;
  return (
    <div className="mb-4 flex flex-wrap gap-2" data-controle-toolbar>
      {PACK_INSPECTORS.map((o) => (
        <Link
          key={o.code}
          href={href(o.code, n)}
          aria-current={o.code === inspector ? "true" : undefined}
          className={cn(
            pill,
            o.code === inspector
              ? "border-accent/40 bg-accent-soft font-semibold text-accent"
              : "border-border bg-surface font-medium text-muted hover:bg-surface-2 hover:text-fg",
          )}
        >
          {o.label}
        </Link>
      ))}
      <span className="mx-1 hidden w-px bg-border sm:block" aria-hidden />
      {PERIODS.map((p) => (
        <Link
          key={p.n}
          href={href(inspector, p.n)}
          aria-current={p.n === n ? "true" : undefined}
          className={cn(
            pill,
            p.n === n
              ? "border-accent/40 bg-accent-soft font-semibold text-accent"
              : "border-border bg-surface font-medium text-muted hover:bg-surface-2 hover:text-fg",
          )}
        >
          {p.label}
        </Link>
      ))}
    </div>
  );
}

/** Part des pièces prêtes et bouton du dossier (`zip` : null sans le droit de le télécharger). */
export function Resume({ summary, zip }: { summary: Controle["summary"]; zip: string | null }) {
  return (
    <Card data-controle-summary>
      <div className="flex flex-wrap items-center gap-4">
        <div
          className={cn(
            "grid h-20 w-20 shrink-0 place-items-center rounded-full text-2xl font-bold text-white",
            summary.missing ? "bg-ko-bright" : summary.toCheck ? "bg-wait-3" : summary.employees ? "bg-ok" : "bg-stone",
          )}
          data-pct
        >
          {summary.employees ? `${summary.pct}%` : "—"}
        </div>
        <div className="min-w-0 flex-1 text-sm">
          <p className="text-base font-semibold">
            {summary.missing
              ? `${summary.missing} pièce${summary.missing > 1 ? "s" : ""} manquante${summary.missing > 1 ? "s" : ""}`
              : summary.toCheck
                ? "Presque prêt"
                : summary.employees
                  ? "Dossier prêt"
                  : "Aucun salarié sur la période"}
          </p>
          <p className="text-muted">
            {summary.employees} salarié{summary.employees > 1 ? "s" : ""} · {summary.ready}/{summary.total} pièces
            prêtes{summary.toCheck ? ` · ${summary.toCheck} à vérifier` : ""}
          </p>
        </div>
        {zip && (
          <a
            href={zip}
            className="inline-flex h-12 items-center gap-2 rounded-xl bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong"
            data-controle-zip
          >
            <Download className="h-4 w-4" aria-hidden />
            Télécharger le dossier
          </a>
        )}
      </div>
    </Card>
  );
}

/** « À faire » regroupé par pièce : une ligne par pièce, un bouton par salarié. */
export const groupes = (pieces: Piece[], gaps: Controle["gaps"]) =>
  pieces
    .flatMap((p) => {
      const list = gaps.filter((g) => g.code === p.code);
      return list.length
        ? [
            {
              piece: p,
              list,
              worst: list.some((g) => g.status === "manquant") ? ("manquant" as const) : ("alerte" as const),
            },
          ]
        : [];
    })
    .sort((a, b) => (a.worst === b.worst ? 0 : a.worst === "manquant" ? -1 : 1));

type Lien = (code: string, employeeId: string) => string;
type Groupe = ReturnType<typeof groupes>[number];

/** Au-delà, les noms se replient : 50 salariés sans DPAE poussaient les autres pièces hors de l'écran (C02-275). */
const NAMES = 12;

function Noms({ list, href }: { list: Groupe["list"]; href: Lien }) {
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {list.map((x) => (
        <Link
          key={x.employeeId}
          href={href(x.code, x.employeeId)}
          title={x.detail}
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-xs font-semibold hover:border-accent"
        >
          <span className={cn("h-2 w-2 rounded-full", DOT[x.status])} />
          {x.name}
        </Link>
      ))}
    </div>
  );
}

function PieceAFaire({ g, href }: { g: Groupe; href: Lien }) {
  // Trois noms de trop ne valent pas un repli.
  const more = g.list.length > NAMES + 3 ? g.list.length - NAMES : 0;
  return (
    <li className="py-3" data-gap={g.piece.code}>
      <p className="flex items-center gap-2 font-semibold">
        <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", DOT[g.worst])} />
        {g.piece.label}
        <span className="whitespace-nowrap font-normal text-muted">· {g.list.length}</span>
      </p>
      <Noms list={more ? g.list.slice(0, NAMES) : g.list} href={href} />
      {more > 0 && (
        <details className="text-xs text-muted" data-gap-more>
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent lg:min-h-8">
            Voir les {more} autres
          </summary>
          <Noms list={g.list.slice(NAMES)} href={href} />
        </details>
      )}
      {new Set(g.list.map((x) => x.detail)).size === 1 ? (
        <p className="mt-1.5 text-xs text-muted">{g.list[0]!.detail}</p>
      ) : (
        <details className="mt-1 text-xs text-muted" data-gap-details>
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent lg:min-h-8">
            Ce qui manque à chacun
          </summary>
          <ul className="space-y-1">
            {g.list.map((x) => (
              <li key={x.employeeId}>
                <span className="font-semibold text-fg">{x.name}</span> : {x.detail}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

export function AFaire({ groups, href }: { groups: Groupe[]; href: Lien }) {
  return (
    <Card data-controle-gaps>
      <CardTitle>À faire</CardTitle>
      {!groups.length ? (
        <p className="text-sm text-muted">Rien à faire.</p>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {groups.map((g) => (
            <PieceAFaire key={g.piece.code} g={g} href={href} />
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Sens des couleurs présentes dans le tableau : au doigt, l'infobulle d'une pastille ne s'ouvre pas (C12-242). */
function Legende({ rows, pieces }: { rows: Controle["rows"]; pieces: Piece[] }) {
  const codes = new Set(pieces.map((p) => p.code));
  const vus = new Set(rows.flatMap((r) => r.pieces.filter((x) => codes.has(x.code)).map((x) => x.status)));
  return (
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" data-controle-legend>
      {(Object.keys(DOT) as PieceStatus[])
        .filter((s) => vus.has(s))
        .map((s) => (
          <li key={s} className="flex items-center gap-1.5">
            <span className={cn("h-2.5 w-2.5 rounded-full", DOT[s])} aria-hidden />
            {PIECE_STATUS_LABEL[s]}
          </li>
        ))}
    </ul>
  );
}

/** Une ligne par salarié, une pastille par pièce. */
export function ParSalarie({ rows, pieces }: { rows: Controle["rows"]; pieces: Piece[] }) {
  return (
    <Card data-controle-table>
      <CardTitle>Par salarié</CardTitle>
      {!rows.length ? (
        <p className="text-sm text-muted">Aucun salarié sur la période.</p>
      ) : (
        <div className="overflow-x-auto">
          <PhoneTable compact className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="py-2 pr-3 font-medium">Salarié</th>
                {pieces.map((p) => (
                  <th key={p.code} className="px-1 py-2 text-center font-medium">
                    {p.short}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 pr-3">
                    <Link href={`/equipe/${r.id}`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                    <span className="block text-xs text-muted">{r.position}</span>
                  </td>
                  {pieces.map((p) => {
                    const x = r.pieces.find((y) => y.code === p.code)!;
                    return (
                      <td key={p.code} className="px-1 py-2 text-center">
                        <span
                          role="img"
                          aria-label={`${PIECE_STATUS_LABEL[x.status]} : ${x.detail}`}
                          title={`${PIECE_STATUS_LABEL[x.status]} : ${x.detail}`}
                          className={cn("inline-block h-3.5 w-3.5 rounded-full", DOT[x.status])}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </PhoneTable>
          <Legende rows={rows} pieces={pieces} />
        </div>
      )}
    </Card>
  );
}

/** Liens déjà donnés à un contrôleur. */
export function LiensDonnes({ shares, est }: { shares: Awaited<ReturnType<typeof listRhShares>>; est: string }) {
  return (
    <Card>
      <CardTitle>Liens donnés</CardTitle>
      <ul className="divide-y divide-border text-sm">
        {shares.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5" data-share={x.state}>
            <span className="min-w-0">
              <span className="font-medium">
                {x.inspectorLabel}
                {x.label ? ` · ${x.label}` : ""}
              </span>
              <span className="block text-xs text-muted">
                Jusqu&apos;au {dt(x.expiresAt)} · {x.accessCount} ouverture{x.accessCount > 1 ? "s" : ""}
              </span>
              {x.state === "sans_auteur" && (
                <span className="block text-xs font-semibold text-danger">
                  {x.createdByName} n&apos;a plus les droits sur ce dossier&nbsp;: donnez un nouvel accès.
                </span>
              )}
            </span>
            <span className="flex items-center gap-2">
              <Badge tone={x.state === "actif" ? "success" : x.state === "sans_auteur" ? "danger" : "neutral"}>
                {STATE[x.state]}
              </Badge>
              {(x.state === "actif" || x.state === "sans_auteur") && <RevokeRhShare establishmentId={est} id={x.id} />}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
