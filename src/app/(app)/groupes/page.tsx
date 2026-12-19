import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { getClubConnection, listGroupBookings, type GroupListItem } from "@/lib/services/marketing/group-bookings";
import { GROUP_SOURCE_LABEL, serviceLabel, type GroupService } from "@/lib/groups/club";
import { Money, formatEUR } from "@/lib/finance";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { connectClubAction, disconnectClubAction, syncClubAction } from "./actions";

export const metadata: Metadata = { title: "Groupes" };
const dayTitle = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(
    new Date(`${iso}T12:00:00Z`),
  );
const monthTitle = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", month: "long", year: "numeric" }).format(
    new Date(`${iso.slice(0, 7)}-15T12:00:00Z`),
  );
const stamp = (d: Date) =>
  new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
const money = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));

function StateBadge({ g }: { g: GroupListItem }) {
  if (g.state === "annulee") return <Badge tone="danger">Annulé</Badge>;
  if (g.unseen && g.lastChange === "modification") return <Badge tone="warning">Modifié</Badge>;
  if (g.unseen && g.lastChange === "creation") return <Badge tone="accent">Nouveau</Badge>;
  return g.state === "option" ? <Badge tone="info">Option</Badge> : <Badge tone="success">Réservé</Badge>;
}

export default async function GroupesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  if (!hasPermission(s.ctx, "reservations.view"))
    return (
      <EmptyState title="Accès aux réservations non accordé">
        Demandez à la direction le droit de voir les réservations.
      </EmptyState>
    );
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const [list, conn] = await Promise.all([
    listGroupBookings(s.ctx, est.id, todayParis()),
    getClubConnection(s.ctx, est.id),
  ]);
  const canSettings = hasPermission(s.ctx, "reservations.settings") && hasPermission(s.ctx, "reservations.manage");
  const canSync = hasPermission(s.ctx, "reservations.manage");
  const months = new Map<string, GroupListItem[]>();
  for (const g of list.items) months.set(g.day.slice(0, 7), [...(months.get(g.day.slice(0, 7)) ?? []), g]);

  return (
    <>
      <PageHeader
        eyebrow="Marketing · Groupes"
        title="Groupes"
        description={`Les groupes du ${GROUP_SOURCE_LABEL} arrivent ici tout seuls : nouveaux, modifiés, annulés. Les couverts s'affichent sous chaque jour du planning.`}
        actions={<EstablishmentPicker action="/groupes" establishments={scope.establishments} selected={est.id} />}
      />

      <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card>
          <p className="text-xs text-muted">Groupes à venir</p>
          <p className="num mt-2 text-h2 font-bold leading-none text-fg" data-groups-count>
            {list.stats.groups}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Personnes</p>
          <p className="num mt-2 text-h2 font-bold leading-none text-fg" data-groups-pax>
            {list.stats.pax}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-muted">À valider chez le Club</p>
          <p className="num mt-2 text-h2 font-bold leading-none text-fg">{list.stats.toValidate}</p>
          <p className="text-xs text-muted">sous 48 h</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Chiffre d&apos;affaires TTC prévu</p>
          {list.stats.total === null ? (
            <p className="mt-2 text-sm text-muted">Réservé à la direction</p>
          ) : (
            <>
              <p className="num mt-2 text-h3 font-bold leading-none text-fg">{formatEUR(Money.of(list.stats.total))}</p>
              {!list.stats.totalComplete && <p className="text-xs text-warning">Total manquant sur certains groupes</p>}
            </>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-4">
          {!list.items.length ? (
            <EmptyState title="Aucun groupe à venir">
              Dès que le compte du Club est relié, ses groupes arrivent ici.
            </EmptyState>
          ) : (
            [...months].map(([m, items]) => {
              const live = items.filter((i) => i.state !== "annulee");
              return (
                <Card key={m} className="!p-0" data-month={m}>
                  <div className="flex items-baseline justify-between gap-3 border-b border-border px-5 py-3">
                    <span className="font-semibold first-letter:uppercase">{monthTitle(m)}</span>
                    <span className="num text-sm">
                      <b>{live.length}</b> groupe(s) · <b>{live.reduce((a, i) => a + i.pax + i.childPax, 0)}</b> pers.
                    </span>
                  </div>
                  <ul className="divide-y divide-border">
                    {items.map((g) => (
                      <li key={g.id} data-group={g.externalRef}>
                        <Link
                          href={`/groupes/${g.id}`}
                          className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-sm hover:bg-surface-2 ${g.state === "annulee" ? "opacity-60" : ""}`}
                        >
                          <span className="w-28 shrink-0">
                            <span
                              className={`block font-semibold first-letter:uppercase ${g.state === "annulee" ? "line-through" : ""}`}
                            >
                              {dayTitle(g.day)}
                            </span>
                            <span className="num text-xs text-muted">
                              {g.time.replace(":", " h ")} · {serviceLabel(g.service as GroupService) || "—"}
                            </span>
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="font-medium">{g.agency || "Agence non précisée"}</span>
                            {g.groupName && <span className="text-muted"> · {g.groupName}</span>}
                            {g.menuTitle && <span className="block truncate text-xs text-muted">{g.menuTitle}</span>}
                          </span>
                          <span className="num text-right">
                            <b className={`text-lead ${g.state === "annulee" ? "line-through" : ""}`}>
                              {g.pax + g.childPax}
                            </b>
                            {g.freePax > 0 && (
                              <span className="text-xs text-muted">
                                {" "}
                                ({g.freePax} gratuit{g.freePax > 1 ? "s" : ""})
                              </span>
                            )}
                            {list.prices && <span className="block text-xs text-muted">{money(g.totalTtc)}</span>}
                          </span>
                          <span className="flex w-24 flex-col items-end gap-1">
                            <StateBadge g={g} />
                            {g.toValidate && <Badge tone="warning">À valider</Badge>}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Card>
              );
            })
          )}
        </div>

        <div className="min-w-0 space-y-4">
          <Card data-club-account>
            <h2 className="mb-2 text-lead font-bold tracking-[-0.02em] text-fg">Compte du Club</h2>
            {conn.unavailable ? (
              <Alert tone="info" title="Lecture automatique en préparation">
                {conn.unavailable}
              </Alert>
            ) : conn.connected ? (
              <>
                <p className="text-sm">
                  <Badge tone="success">Relié</Badge>{" "}
                  {conn.lastSyncAt ? (
                    <>Dernière lecture le {stamp(conn.lastSyncAt)}. Prochaine dans 15 min au plus.</>
                  ) : (
                    "Première lecture en attente."
                  )}
                </p>
                {conn.lastError && (
                  <div className="mt-3">
                    <Alert tone="warning" title="Dernière lecture en échec">
                      {conn.lastError}
                    </Alert>
                  </div>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {canSync && (
                    <ActionForm
                      action={syncClubAction}
                      hidden={{ establishmentId: est.id }}
                      submit="Lire maintenant"
                      pending="Lecture…"
                    />
                  )}
                  {canSettings && (
                    <ActionForm
                      action={disconnectClubAction}
                      hidden={{ establishmentId: est.id }}
                      submit="Arrêter la lecture"
                      confirm="Arrêter la lecture du compte du Club ? L'identifiant est effacé, les groupes reçus restent."
                    />
                  )}
                </div>
              </>
            ) : canSettings ? (
              <ActionForm
                action={connectClubAction}
                hidden={{ establishmentId: est.id }}
                submit="Relier le compte"
                pending="Connexion au Club…"
                reset
              >
                <p className="text-sm text-muted">
                  Les mêmes identifiants que sur le site du Club. Ils sont chiffrés et ne sont plus jamais affichés.
                  ALTAIR lit seulement : rien n&apos;est validé ni changé chez le Club.
                </p>
                <div>
                  <Label htmlFor="club-login" required>
                    Identifiant
                  </Label>
                  <Input id="club-login" name="login" autoComplete="off" required />
                </div>
                <div>
                  <Label htmlFor="club-password" required>
                    Mot de passe
                  </Label>
                  <Input id="club-password" name="password" type="password" autoComplete="new-password" required />
                </div>
              </ActionForm>
            ) : (
              <p className="text-sm text-muted">Compte non relié. La direction peut le relier ici.</p>
            )}
          </Card>
          {list.stats.toValidate > 0 && (
            <Alert tone="warning" title={`${list.stats.toValidate} fiche(s) à valider sous 48 h`}>
              La validation se fait sur le site du Club, avec le bouton « OK » de chaque fiche. ALTAIR ne valide jamais
              à votre place.
            </Alert>
          )}
        </div>
      </div>
    </>
  );
}
