import { Fragment } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { UtensilsCrossed } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listShiftTemplates, suggestShiftTemplates } from "@/lib/services/team/planning-rapide";
import { planningFavoriteAbsences } from "@/lib/services/team/planning-absences";
import { teamNames } from "@/lib/services/team/team-lecture";
import { ABSENCE_KINDS, fmtHours, shiftColor, templateHours, templateMinutes } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { PhoneFold } from "@/components/ui/phone-fold";
import { ChoixRestaurant } from "@/components/ui/choix-restaurant";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { DeleteTemplateButton, FavoriteAbsenceToggle, TemplateForm } from "../editors";
import { SuggestionButton } from "./suggestion";
import { StarterShifts } from "./starter-shifts";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Horaires types" };

export default async function ShiftTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est)
    return (
      <>
        <PageHeader eyebrow="RH & Planning" title="Horaires types" />
        <EmptyState title="Aucun établissement" />
      </>
    );
  const canManage = hasPermission(s.ctx, "team.manage");
  const [templates, teams, suggestions, favorites] = await Promise.all([
    listShiftTemplates(s.ctx, est.id),
    teamNames(s.ctx),
    canManage ? suggestShiftTemplates(s.ctx, est.id, todayParis()) : Promise.resolve([]),
    planningFavoriteAbsences(s.ctx, est.id),
  ]);
  const c = { establishmentId: est.id, vue: "semaine" };
  const editId = typeof sp.modifier === "string" ? sp.modifier : null;
  return (
    <Fragment key={est.id}>
      <PageHeader
        eyebrow="RH & Planning"
        title="Horaires types"
        description={`Vos horaires habituels pour ${est.name}. Sur le planning, glissez-les sur une case ou choisissez-les en un clic à l'ajout d'un shift.`}
        actions={
          <Link href={`/planning?e=${est.id}`} className="hidden text-sm text-muted hover:text-fg lg:inline">
            ← Retour au planning
          </Link>
        }
      />
      {/* « Tous » choisi en haut : la page règle un seul restaurant, on le voit et on en change ici (C07-127). */}
      <ChoixRestaurant page="/planning/modeles" establishments={scope.establishments} selected={est.id} />
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Card>
          <CardTitle hint={templates.length ? pluriel(templates.length, "shift prédéfini") : undefined}>
            Vos shifts prédéfinis
          </CardTitle>
          {!templates.length ? (
            canManage && !suggestions.length ? (
              <StarterShifts establishmentId={est.id} />
            ) : (
              <p className="text-sm text-muted">Aucun pour l&apos;instant.</p>
            )
          ) : (
            <ul className="divide-y divide-border" data-templates>
              {templates.map((t) => (
                <li key={t.id} className="py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      className={cn(
                        "rounded-lg border px-2 py-1 text-xs font-semibold",
                        shiftColor({ color: t.color, team: t.team ?? "" }).cls,
                      )}
                    >
                      {t.name}
                    </span>
                    <span className="num text-sm">{templateHours(t)}</span>
                    {t.resumeStart && (
                      <span className="rounded-full bg-surface-3 px-2 py-0.5 text-xs font-semibold text-muted">
                        coupure
                      </span>
                    )}
                    {t.meals > 0 && (
                      <span
                        className="rounded-full bg-surface-3 px-2 py-0.5 text-xs font-semibold text-muted"
                        data-template-meal-badge
                      >
                        <UtensilsCrossed aria-hidden className="inline h-3.5 w-3.5 -mt-0.5" /> repas compris
                      </span>
                    )}
                    <span className="text-xs text-muted">
                      {t.breakMinutes ? `pause ${t.breakMinutes} min · ` : ""}
                      {fmtHours(templateMinutes(t))} · {t.team ?? "toutes équipes"}
                    </span>
                    {canManage && (
                      <span className="ml-auto flex items-center gap-1">
                        <Link
                          href={`/planning/modeles?e=${est.id}&modifier=${t.id}`}
                          className="inline-flex h-8 items-center justify-center rounded-btn px-3 text-meta font-semibold text-muted hover:bg-surface-2 hover:text-fg"
                        >
                          Modifier
                        </Link>
                        <DeleteTemplateButton c={c} id={t.id} name={t.name} />
                      </span>
                    )}
                  </div>
                  {canManage && editId === t.id && (
                    <div className="mt-3 rounded-xl border border-border bg-surface-2/60 p-4">
                      <TemplateForm c={c} teams={teams} template={t} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
        {canManage && (
          <div className="space-y-6 xl:row-span-2">
            <Card>
              <CardTitle>Nouveau shift prédéfini</CardTitle>
              <TemplateForm c={c} teams={teams} />
            </Card>
            {suggestions.length > 0 && (
              <Card data-suggestions>
                <CardTitle hint="Horaires posés au moins 3 fois ces 8 dernières semaines">
                  Suggestions tirées de vos plannings
                </CardTitle>
                <ul className="space-y-2 text-sm">
                  {suggestions.map((x) => (
                    <li
                      key={`${x.team}-${x.startTime}-${x.endTime}-${x.breakMinutes}`}
                      className="flex flex-wrap items-center gap-3"
                    >
                      <span className="num">
                        {x.startTime}–{x.endTime}
                      </span>
                      <span className="text-xs text-muted">
                        {x.team} · {x.n} fois{x.breakMinutes ? ` · pause ${x.breakMinutes} min` : ""}
                      </span>
                      <SuggestionButton
                        c={c}
                        s={{
                          name: x.tag ?? `${x.startTime}–${x.endTime}`,
                          team: x.team,
                          startTime: x.startTime,
                          endTime: x.endTime,
                          breakMinutes: x.breakMinutes,
                          tag: x.tag,
                        }}
                      />
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        )}
        {canManage && (
          <Card data-favorite-absences-card>
            <CardTitle hint="Glissez-les sur la grille comme un shift prédéfini">Absences en favori</CardTitle>
            <p className="mb-3 text-meta text-muted">
              Touchez l&apos;étoile pour mettre une absence en favori : elle apparaît au-dessus de la grille et en un
              clic dans le volet « + ».
            </p>
            {/* 25 absences à la suite : au téléphone, elles s'ouvrent au toucher (C07-151). */}
            <PhoneFold
              label={favorites.length ? `${pluriel(favorites.length, "absence")} en favori` : "Choisir les absences"}
            >
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(9rem,100%),1fr))] gap-2">
                {ABSENCE_KINDS.map((k) => (
                  <FavoriteAbsenceToggle
                    key={k.code}
                    c={c}
                    kind={k.code}
                    label={k.label}
                    on={favorites.includes(k.code)}
                  />
                ))}
              </div>
            </PhoneFold>
          </Card>
        )}
      </div>
    </Fragment>
  );
}
