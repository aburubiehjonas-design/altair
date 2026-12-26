import type { Metadata } from "next";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getLeaveSettings, leaveCounters, type ContractFilter } from "@/lib/services/team/leave";
import { LEAVE_RULES_NOTE, LEAVE_UNITS, fmtDays, fmtRestHours, isNegative } from "@/lib/team/leave";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Card,
  CardTitle,
  EmptyState,
  Input,
  PageHeader,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { PHONE_CARDS_TROIS, vide } from "@/components/ui/phone-cards";
import { cn } from "@/components/ui/cn";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { saveLeaveSettingsAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Compteurs de congés payés" };
const fr = (d: string) => d.split("-").reverse().join("/");
const FILTERS: { code: ContractFilter; label: string }[] = [
  { code: "en_cours", label: "Contrats en cours" },
  { code: "sortis", label: "Contrats terminés" },
  { code: "tous", label: "Tous les contrats" },
];

/** Rien de l'année précédente : trois cases à zéro de moins sur la carte du téléphone. */
const noPrev = (cp: { acquiredPrev: string; takenPrev: string; balancePrev: string }) =>
  [cp.acquiredPrev, cp.takenPrev, cp.balancePrev].every((v) => Number(v) === 0);

function Days({ v, strong }: { v: string; strong?: boolean }) {
  return (
    <span
      className={cn(
        "tabular-nums whitespace-nowrap",
        isNegative(v) && "font-semibold text-danger",
        strong && "font-semibold",
      )}
      data-negative={isNegative(v) ? "" : undefined}
    >
      {fmtDays(v)}
    </span>
  );
}

export default async function LeaveCountersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const scope = await loadScope(s.ctx, sp);
  const filter = (FILTERS.find((f) => f.code === one("c"))?.code ?? "en_cours") as ContractFilter;
  const q = one("q").slice(0, 80);
  const today = todayParis();
  const rows = await leaveCounters(s.ctx, { establishmentIds: scope.establishmentIds, filter, search: q, today });
  const canManage = hasPermission(s.ctx, "team.manage");
  const settingsEst =
    scope.selection !== "all"
      ? scope.establishments.find((e) => e.id === scope.selection)
      : scope.establishments.length === 1
        ? scope.establishments[0]
        : undefined;
  const settings = settingsEst ? await getLeaveSettings(s.ctx, settingsEst.id) : null;
  const first = rows.find((r) => r.cp.eligible)?.cp;
  const negatives = rows.filter((r) => isNegative(r.cp.total) || (r.rc.shown && r.rc.balanceMin < 0)).length;
  const toConfirm = rows.filter((r) => r.cp.eligible && r.cp.toConfirm).length;
  // Un seul restaurant affiché : son nom est déjà dans le filtre, la colonne ne dirait que lui (C02-204).
  const several = new Set(rows.map((r) => r.employee.establishment)).size > 1;
  const anyRc = rows.some((r) => r.rc.shown);
  const exportHref = `/equipe/conges/export?${new URLSearchParams({ e: scope.selection, c: filter, ...(q ? { q } : {}) })}`;
  const unitLabel = (u: string) => LEAVE_UNITS.find((x) => x.code === u)?.label.toLowerCase() ?? u;
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Compteurs de congés payés"
        description={
          <>
            Compteurs au {fr(today)}. Période d&apos;acquisition du 1er juin N au 31 mai N+1
            {first ? (
              <>
                {" "}
                (actuelle : du {fr(first.periodStart)} au {fr(first.periodEnd)}, mois crédités jusqu&apos;au{" "}
                {first.countedThrough ? fr(first.countedThrough) : "—"})
              </>
            ) : null}
            . Tout est calculé seul à partir des contrats, du planning et des demandes acceptées.
          </>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/equipe/demandes" className={buttonClass("secondary", "sm") + " h-9"}>
              Demandes d&apos;absence
            </Link>
            <a href={exportHref} className={buttonClass("secondary", "sm") + " h-9"} data-leave-export>
              Exporter (CSV)
            </a>
          </div>
        }
      />
      <form
        method="get"
        action="/equipe/conges"
        className="mb-4 grid grid-cols-2 items-end gap-2 sm:flex"
        role="search"
      >
        <div className="min-w-0">
          <label htmlFor="l-e" className="mb-1.5 block text-meta font-medium text-fg">
            Établissement
          </label>
          <select
            id="l-e"
            name="e"
            defaultValue={scope.selection}
            className="h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
          >
            {scope.establishments.length > 1 && <option value="all">Tous les établissements</option>}
            {scope.establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="l-c" className="mb-1.5 block text-meta font-medium text-fg">
            Contrats
          </label>
          <select
            id="l-c"
            name="c"
            defaultValue={filter}
            className="h-10 w-full rounded-btn border border-border px-3 text-sm text-fg"
          >
            {FILTERS.map((f) => (
              <option key={f.code} value={f.code}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0 flex-1">
          <label htmlFor="l-q" className="mb-1.5 block text-meta font-medium text-fg">
            Rechercher
          </label>
          <Input id="l-q" name="q" defaultValue={q} placeholder="Nom, équipe…" className="w-full" />
        </div>
        <SubmitOnChange />
        <button
          type="submit"
          className="h-10 rounded-btn border border-border px-4 text-sm bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
        >
          Afficher
        </button>
      </form>
      {negatives > 0 && (
        <div className="mb-4">
          <Alert tone="warning" title={`${pluriel(negatives, "salarié")} avec un solde négatif`}>
            Plus de jours pris que de jours acquis : à régulariser avec le cabinet de paie (en rouge ci-dessous).
          </Alert>
        </div>
      )}
      {toConfirm > 0 && (
        <div className="mb-4">
          <Alert tone="warning" title={`${pluriel(toConfirm, "solde")} N-1 à confirmer`}>
            Plus d&apos;une année de reliquat : les congés pris avant l&apos;arrivée dans ALTAIR manquent sans doute.
            Ouvrez le détail du salarié pour reprendre les soldes de son dernier bulletin.
          </Alert>
        </div>
      )}
      {!rows.length ? (
        <EmptyState title="Aucun salarié">
          Aucun salarié ne correspond à ces filtres. Les compteurs apparaissent dès qu&apos;un contrat est enregistré
          sur la fiche.
        </EmptyState>
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table
              className={cn(tableClass, PHONE_CARDS_TROIS, "md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5")}
              data-leave-table
            >
              <thead>
                <tr>
                  <th>Collaborateur</th>
                  {several && <th className="md:max-xl:hidden">Établissement</th>}
                  <th className="md:max-xl:hidden">Équipe</th>
                  <th className="border-l border-border">Acquis N-1</th>
                  <th>Pris N-1</th>
                  <th>Solde N-1</th>
                  <th className="border-l border-border">Acquis N</th>
                  <th>Pris N</th>
                  <th>Solde N</th>
                  <th className="border-l border-border">Solde total</th>
                  <th>Posés à venir</th>
                  {anyRc && <th className="border-l border-border">Repos comp.</th>}
                  <th>
                    <span className="sr-only">Détail</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.employee.id} data-leave-row={r.employee.id}>
                    <td className="case-titre">
                      <Link
                        href={`/equipe/${r.employee.id}`}
                        className="text-accent underline-offset-2 hover:underline"
                      >
                        {r.employee.name}
                      </Link>
                      {/* Tablette : ces deux colonnes passent sous le nom, le tableau tient dans l'écran (C02-194). */}
                      <span className="hidden text-xs text-muted md:max-xl:block">
                        {[several && r.employee.establishment, r.employee.team].filter(Boolean).join(" · ")}
                      </span>
                    </td>
                    {several && (
                      <td data-label="Établissement" className="md:max-xl:hidden">
                        {r.employee.establishment}
                      </td>
                    )}
                    <td data-label="Équipe" className="case-large md:max-xl:hidden">
                      {r.employee.team}
                    </td>
                    {!r.cp.eligible ? (
                      <td colSpan={8} className="border-l border-border text-xs text-muted case-pleine">
                        Non concerné (
                        {r.contractKind === "extra"
                          ? "extra : indemnité de 10 % versée avec chaque contrat"
                          : r.contractKind
                            ? "stage ou dirigeant"
                            : "aucun contrat enregistré"}
                        )
                      </td>
                    ) : (
                      <>
                        <td className={cn("border-l border-border", vide(noPrev(r.cp)))} data-label="Acquis N-1">
                          <Days v={r.cp.acquiredPrev} />
                        </td>
                        <td className={vide(noPrev(r.cp))} data-label="Pris N-1">
                          <Days v={r.cp.takenPrev} />
                        </td>
                        <td className={vide(noPrev(r.cp))} data-label="Solde N-1">
                          <Days v={r.cp.balancePrev} />
                          {r.cp.toConfirm && <span className="block text-xs text-warning">à confirmer</span>}
                        </td>
                        <td className="border-l border-border" data-label="Acquis N">
                          <Days v={r.cp.acquiredCur} />
                        </td>
                        <td data-label="Pris N">
                          <Days v={r.cp.takenCur} />
                        </td>
                        <td data-label="Solde N">
                          <Days v={r.cp.balanceCur} />
                        </td>
                        <td className="border-l border-border" data-label="Solde total">
                          <Days v={r.cp.total} strong />
                        </td>
                        <td data-label="Posés à venir" className={cn("case-large", vide(r.cp.upcoming === "0.00"))}>
                          {r.cp.upcoming !== "0.00" ? (
                            <span className="text-muted">
                              <Days v={r.cp.upcoming} /> → <Days v={r.cp.projected} />
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                      </>
                    )}
                    {anyRc && (
                      <td className="border-l border-border tabular-nums" data-label="Repos comp.">
                        {r.rc.shown ? (
                          <span className={cn(r.rc.balanceMin < 0 && "font-semibold text-danger")}>
                            {fmtRestHours(r.rc.balanceMin)}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                    )}
                    <td className="case-pleine">
                      <Link
                        href={`/equipe/conges/${r.employee.id}`}
                        className={buttonClass("secondary", "sm") + " whitespace-nowrap"}
                      >
                        Voir le détail
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <MotsDuTableau
            mots={{
              "Acquis N-1": "Les jours gagnés pendant l'année de congés précédente.",
              "Solde N-1": "Ce qu'il en reste. Ces jours sont utilisés en premier.",
              "Acquis N": "Les jours gagnés depuis le début de l'année de congés en cours.",
              "Solde N": "Ce qu'il reste des jours de l'année en cours.",
              "Posés à venir": "Les congés déjà inscrits au planning après aujourd'hui.",
            }}
          />
          <p className="mt-3 text-xs text-muted">
            Unité : {[...new Set(rows.map((r) => unitLabel(r.settings.cpUnit)))].join(", ")}. Les CP pris
            s&apos;imputent d&apos;abord sur N-1, puis sur N. « Posés à venir » : CP au planning après aujourd&apos;hui,
            avec le solde prévisionnel. {LEAVE_RULES_NOTE}
          </p>
        </Card>
      )}
      {canManage && (
        <Card className="mt-6 max-w-2xl">
          <CardTitle hint={settingsEst ? settingsEst.name : undefined}>Réglages du calcul</CardTitle>
          {!settingsEst || !settings ? (
            <p className="text-sm text-muted">Choisissez un établissement dans le filtre pour régler son calcul.</p>
          ) : (
            <ActionForm
              action={saveLeaveSettingsAction}
              hidden={{
                establishmentId: settingsEst.id,
                [CHAMPS_LUS]: champsLus({
                  cpUnit: settings.cpUnit,
                  overtimeAsRest: settings.overtimeAsRest ? "on" : "",
                }),
              }}
              submit="Enregistrer"
            >
              <fieldset className="space-y-1 text-sm">
                <legend className="mb-1 text-meta font-medium">Décompte des congés</legend>
                {LEAVE_UNITS.map((u) => (
                  <label key={u.code} className="flex items-center gap-2">
                    <input type="radio" name="cpUnit" value={u.code} defaultChecked={settings.cpUnit === u.code} />{" "}
                    {u.label} <span className="text-xs text-muted">({u.hint})</span>
                  </label>
                ))}
              </fieldset>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  name="overtimeAsRest"
                  defaultChecked={settings.overtimeAsRest}
                  className="mt-1"
                />
                <span>
                  Heures supplémentaires converties en repos compensateur (au lieu d&apos;être payées) : chaque semaine
                  terminée crédite les heures au-delà du contrat (au moins 35 h), majorées (+10 %, +20 %, +50 %),
                  d&apos;après les shifts validés ou la pointeuse. Ces heures ne sont plus dans les colonnes payées de
                  la fin de mois. Un jour « Repos compensateur » au planning retire 1/5 des heures hebdomadaires du
                  contrat. Le réglage vaut à partir du mois en cours : les mois passés gardent le leur.
                </span>
              </label>
              <p className="text-xs text-muted">
                À valider avec votre expert-comptable ou cabinet de paie (accord d&apos;entreprise ou décision de
                l&apos;employeur).
              </p>
            </ActionForm>
          )}
        </Card>
      )}
    </>
  );
}
