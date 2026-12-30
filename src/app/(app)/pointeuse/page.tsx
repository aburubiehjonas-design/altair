import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { dayBoard } from "@/lib/services/team/clock-tableaux";
import { serviceDay } from "@/lib/team/clock";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { approveDayAction } from "./actions";
import { isCalendarDay } from "@/lib/format/date-heure";
import { PendingDays } from "./pending-days";
import { StaffSearch, nomCherche, parNom } from "./staff-search";
import { ChoixDuJour, Chiffres } from "./jour";
import { CartesJournee, TableauJournee } from "./journee";
import { DepartsIndiques } from "./departs-indiques";
import { Saisie } from "./saisie";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Pointeuse" };

export default async function ClockDayPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("clock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const today = serviceDay(new Date());
  const raw = typeof sp.d === "string" && isCalendarDay(sp.d) ? sp.d : today;
  const day = raw > today ? today : raw;
  const canManage = hasPermission(s.ctx, "clock.manage");
  // Reporter écrit dans le planning : sans ce droit, le bouton ne pouvait que refuser.
  const canApply = canManage && hasPermission(s.ctx, "team.manage");
  // La borne se pose sur la tablette : le comptable la voyait et tombait sur « Accès refusé ».
  const canKiosk = hasPermission(s.ctx, "clock.kiosk");
  const b = est ? await dayBoard(s.ctx, est.id, day) : null;
  // Restaurant qui démarre : « Ouvrir la borne » ne menait à rien, personne ne pouvait y pointer (tour 255).
  const sansEquipe = !!b && !b.employees.length && !b.rows.length && hasPermission(s.ctx, "team.manage");
  const cherche = nomCherche(sp.q);
  // « À regarder » : seulement les lignes avec une remarque, sinon il fallait les repérer une à une dans toute l'équipe.
  const aRegarder = sp.voir === "regarder";
  const rows = parNom(b?.rows ?? [], cherche).filter((r) => !aRegarder || r.issues.length > 0);
  const waiting = b?.rows.reduce((t, r) => t + r.pending, 0) ?? 0;
  const label = dateFr({
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(`${day}T12:00:00Z`));
  const q = (d: string) => `/pointeuse?e=${est?.id ?? ""}&d=${d}`;
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Pointeuse"
        meta={`${label.charAt(0).toUpperCase()}${label.slice(1)} : qui est là, les heures pointées et les écarts avec le planning. Un pointage entre minuit et 5 h compte pour la veille.`}
        actions={
          <EstablishmentPicker action="/pointeuse" establishments={scope.establishments} selected={est?.id ?? ""} />
        }
      />
      {!est || !b ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-6">
          <ChoixDuJour establishmentId={est.id} day={day} today={today} href={q} canKiosk={canKiosk} />
          {/* Trois chiffres côte à côte, même sur téléphone (v0.365) : avant, trois grandes cartes empilées. */}
          <Chiffres b={b} past={day < today} />
          {canManage && <PendingDays ctx={s.ctx} establishmentId={est.id} day={day} href={q} />}
          {canManage && <DepartsIndiques ctx={s.ctx} establishmentId={est.id} day={day} rows={b.rows} />}
          {canManage && waiting > 1 && (
            <Alert tone="warning" title={`${waiting} pointages faits hors ligne attendent votre accord`}>
              Ils ne comptent pas encore. Validez-les un par un ci-dessous, ou tous ensemble.
              <ActionForm
                action={approveDayAction}
                hidden={{ establishmentId: est.id, day }}
                submit={`Accepter les ${waiting}`}
                pending="Un instant…"
                confirm={{
                  message:
                    "Accepter tous les pointages faits hors ligne ce jour-là ? Ils compteront dans les heures. Chacun reste visible et peut être annulé avec un motif.",
                  confirmLabel: "Accepter",
                  danger: false,
                }}
                buttonClass="mt-2 inline-flex min-h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 pointer-coarse:min-h-12"
              />
            </Alert>
          )}
          {!b.rows.length ? (
            <EmptyState
              title="Personne n'est prévu ni n'a pointé ce jour-là"
              action={
                sansEquipe ? (
                  <Link
                    href="/equipe/nouveau"
                    className="text-sm text-accent hover:underline"
                    data-pointeuse-sans-equipe
                  >
                    Ajouter un premier salarié
                  </Link>
                ) : canManage && canKiosk ? (
                  <Link href={`/pointeuse/borne?e=${est.id}`} className="text-sm text-accent hover:underline">
                    Ouvrir la borne
                  </Link>
                ) : undefined
              }
            >
              Chaque salarié pointe sur la borne : il touche sa carte et signe. Les shifts du planning apparaissent ici
              même sans pointage.
            </EmptyState>
          ) : (
            <div className="@container space-y-3">
              <StaffSearch
                action="/pointeuse"
                keep={{ e: est.id, d: day, ...(aRegarder ? { voir: "regarder" } : {}) }}
                q={cherche}
                total={aRegarder ? b.withIssues : b.rows.length}
                found={rows.length}
              />
              {(aRegarder || (b.withIssues > 0 && b.rows.length > b.withIssues)) && (
                <Link
                  href={`${q(day)}${cherche ? `&q=${encodeURIComponent(cherche)}` : ""}${aRegarder ? "" : "&voir=regarder"}`}
                  className="inline-flex min-h-10 items-center text-sm font-medium text-accent hover:underline pointer-coarse:min-h-12"
                  data-a-regarder
                >
                  {aRegarder ? "Voir toute la journée" : `Voir seulement les lignes à regarder (${b.withIssues})`}
                </Link>
              )}
              {aRegarder && !b.withIssues && <p className="text-sm text-muted">Plus rien à regarder ce jour-là.</p>}
              <TableauJournee rows={rows} photos={b.photos} day={day} today={today} canManage={canManage} />
              {/* Téléphone (v0.365) et tablette (v0.894) : une carte par salarié, sans tableau qui déborde. */}
              <CartesJournee rows={rows} photos={b.photos} day={day} today={today} canManage={canManage} />
              <MotsDuTableau
                mots={{
                  Prévu: "L'horaire inscrit au planning.",
                  Pointé: "Le temps vraiment travaillé, d'après les pointages.",
                  Écart:
                    "Le temps pointé moins le temps prévu pour les services déjà commencés. « + » : la personne a travaillé plus longtemps que prévu.",
                }}
              />
            </div>
          )}
          {canManage && (b.employees.length > 0 || b.rows.length > 0) && (
            <Saisie establishmentId={est.id} day={day} employees={b.employees} canApply={canApply} />
          )}
        </div>
      )}
    </>
  );
}
