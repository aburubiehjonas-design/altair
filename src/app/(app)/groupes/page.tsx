import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { getClubConnection, listGroupBookings, type GroupListItem } from "@/lib/services/marketing/group-bookings";
import { GROUP_SOURCE_LABEL, serviceLabel, type GroupService } from "@/lib/groups/club";
import { Money, formatEUR } from "@/lib/finance";
import { Ailleurs } from "@/components/ui/ailleurs";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { db } from "@/lib/db/pool";
import { closedDays } from "@/lib/services/marketing/post-facts";
import { closedAmong } from "@/lib/services/reservations/reservations-fermetures";
import { coversOnDays, listLeads } from "@/lib/services/marketing/commercial";
import { knownClients } from "@/lib/services/marketing/lead-clients";
import { getOnlineSettings } from "@/lib/services/reservations/online-booking";
import { GroupRequests } from "./requests";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { pluriel } from "@/lib/format/pluriel";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Groupes" };
const dayTitle = (iso: string) =>
  dateFr({ timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${iso}T12:00:00Z`));
const monthTitle = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", month: "long", year: "numeric" }).format(
    new Date(`${iso.slice(0, 7)}-15T12:00:00Z`),
  );
const stamp = (d: Date) =>
  dateFr({
    timeZone: "Europe/Paris",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
const money = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));

const INCONNU = <span className="text-sm font-normal leading-normal text-muted">Donnée manquante</span>;

function StateBadge({ g }: { g: GroupListItem }) {
  if (g.state === "annulee") return <Badge tone="danger">Annulé</Badge>;
  if (g.unseen && g.lastChange === "modification") return <Badge tone="warning">Modifié</Badge>;
  if (g.unseen && g.lastChange === "creation") return <Badge tone="accent">Nouveau</Badge>;
  if (g.unseen && g.lastChange === "reprise") return <Badge tone="warning">Remis</Badge>;
  return g.state === "option" ? <Badge tone="info">Option</Badge> : <Badge tone="success">Réservé</Badge>;
}

export default async function GroupesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reservations.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const canLeads = hasPermission(s.ctx, "quotes.view");
  const [list, conn, leads, online] = await Promise.all([
    listGroupBookings(s.ctx, est.id, todayParis()),
    getClubConnection(s.ctx, est.id),
    canLeads ? listLeads(s.ctx, est.id) : Promise.resolve([]),
    getOnlineSettings(s.ctx, est.id),
  ]);
  // Groupe demandé un jour de fermeture : dit avant d'accepter (C04-297).
  const today = todayParis();
  const asked = leads.flatMap((l) => (l.eventDate && l.eventDate >= today ? [l.eventDate] : [])).sort();
  const closed = asked.length
    ? await closedDays(s.ctx.organizationId, est.id, asked[0]!, asked[asked.length - 1]!, db)
    : [];
  // Ce qui est déjà pris les jours demandés : réservations, groupes du Club, groupes acceptés pas encore notés (C04-325).
  const covers = await coversOnDays(s.ctx, est.id, asked);
  const taken = new Map(
    asked.map((d) => {
      const club = list.items.filter((g) => g.day === d && g.state !== "annulee");
      const accepted = leads.filter((l) => l.eventDate === d && l.stage === "gagne" && !l.noted && !l.cancelled);
      return [
        d,
        [
          covers.get(d) ? `${pluriel(covers.get(d)!, "couvert")} en réservation` : "",
          club.length
            ? `${pluriel(club.length, "groupe")} du Club (${club.reduce((n, g) => n + g.pax + g.childPax, 0)} pers.)`
            : "",
          accepted.length ? `${pluriel(accepted.length, "groupe accepté", "groupes acceptés")} à noter` : "",
        ]
          .filter(Boolean)
          .join(", "),
      ] as const;
    }),
  );
  // Groupe déjà réservé par le Club pendant des congés ou des travaux notés (C04-321). Une journée seulement fermée à la
  // réservation en ligne n'est pas dite : elle l'est peut-être pour ce groupe.
  const shut = await closedAmong(
    s.ctx,
    est.id,
    today,
    list.items.map((g) => g.day),
  );
  // Habitué, VIP ou allergie : su avant de rappeler (C04-330).
  const known = leads.length ? await knownClients(s.ctx, leads) : new Map();
  // Compte du Club non relié et aucun groupe lu : « 0 groupe, 0,00 € » serait une affirmation, on ne sait simplement pas.
  const inconnu = !conn.connected && !list.items.length;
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

      {canLeads && (
        <Ailleurs
          here={est.id}
          restaurants={scope.establishments}
          count={async (id) => (await listLeads(s.ctx, id)).filter((l) => l.stage === "nouveau").length}
          label={(n) => `${pluriel(n, "nouvelle demande")} de groupe`}
          href={(id) => `/groupes?e=${id}`}
        />
      )}
      {canLeads && (leads.length > 0 || (online.enabled && online.groups)) && (
        <GroupRequests
          leads={leads}
          manage={hasPermission(s.ctx, "quotes.manage")}
          today={today}
          book={hasPermission(s.ctx, "reservations.manage") ? { est: est.id } : null}
          closed={new Set(closed)}
          taken={taken}
          known={known}
          focus={typeof sp.demande === "string" ? sp.demande : null}
        />
      )}

      <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card>
          <p className="text-xs text-muted">Groupes à venir</p>
          <p className="num mt-2 text-h2 font-bold leading-none text-fg" data-groups-count>
            {inconnu ? INCONNU : list.stats.groups}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Personnes</p>
          <p className="num mt-2 text-h2 font-bold leading-none text-fg" data-groups-pax>
            {inconnu ? INCONNU : list.stats.pax}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-muted">À valider chez le Club</p>
          <p className="num mt-2 text-h2 font-bold leading-none text-fg">{inconnu ? INCONNU : list.stats.toValidate}</p>
          {!inconnu && <p className="text-xs text-muted">sous 48 h</p>}
        </Card>
        <Card>
          <p className="text-xs text-muted">Chiffre d&apos;affaires TTC prévu</p>
          {list.stats.total === null ? (
            <p className="mt-2 text-sm text-muted">Réservé à la direction</p>
          ) : inconnu ? (
            <p className="mt-2 text-h2 leading-none">{INCONNU}</p>
          ) : (
            <>
              <p className="num mt-2 whitespace-nowrap text-lg font-bold leading-none text-fg sm:text-h3">
                {formatEUR(Money.of(list.stats.total))}
              </p>
              {!list.stats.totalComplete && <p className="text-xs text-warning">Total manquant sur certains groupes</p>}
            </>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-4">
          {!list.items.length ? (
            <EmptyState title={inconnu ? "Groupes du Club pas encore lus" : "Aucun groupe à venir"}>
              {conn.connected
                ? "Les prochains groupes du Club arriveront ici tout seuls."
                : "Dès que le compte du Club est relié, ses groupes arrivent ici."}
            </EmptyState>
          ) : (
            [...months].map(([m, items]) => {
              const live = items.filter((i) => i.state !== "annulee");
              return (
                <Card key={m} className="!p-0" data-month={m}>
                  <div className="flex items-baseline justify-between gap-3 border-b border-border px-5 py-3">
                    <span className="font-semibold first-letter:uppercase">{monthTitle(m)}</span>
                    <span className="num text-sm">
                      <b>{live.length}</b> {live.length >= 2 ? "groupes" : "groupe"} ·{" "}
                      <b>{live.reduce((a, i) => a + i.pax + i.childPax, 0)}</b> pers.
                    </span>
                  </div>
                  <ul className="divide-y divide-border">
                    {items.map((g) => (
                      <li key={g.id} data-group={g.externalRef}>
                        <Link
                          href={`/groupes/${g.id}`}
                          className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 px-5 py-3 text-sm hover:bg-surface-2 sm:flex sm:items-center"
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
                          <span className="min-w-0 max-sm:order-3 max-sm:row-start-2 sm:flex-1">
                            <span className="font-medium">{g.agency || "Agence non précisée"}</span>
                            {g.groupName && <span className="text-muted"> · {g.groupName}</span>}
                            {g.state !== "annulee" && !g.over && shut.has(g.day) && (
                              <span className="block text-xs font-semibold text-warning" data-group-closed>
                                Restaurant noté fermé ce jour-là : prévenez le Club
                              </span>
                            )}
                            {g.goneSince && (
                              <span className="block text-xs font-semibold text-warning" data-group-gone>
                                Plus sur le site du Club depuis le {stamp(g.goneSince)} : vérifiez avec lui
                              </span>
                            )}
                            {g.menuTitle && <span className="block truncate text-xs text-muted">{g.menuTitle}</span>}
                          </span>
                          <span className="num text-right max-sm:order-4 max-sm:row-start-2">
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
                          <span className="flex items-end gap-1 max-sm:order-2 max-sm:justify-end sm:w-24 sm:flex-col">
                            <StateBadge g={g} />
                            {g.toValidate && g.state !== "annulee" && <Badge tone="warning">À valider</Badge>}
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
          {/* Le compte du Club se relie dans Réglages › Connexions (v0.634.2, demande du porteur du 19/12/2026). */}
          <Card data-club-state={conn.connected ? "connected" : "absent"}>
            <p className="text-sm">
              {conn.connected ? (
                <>
                  <Badge tone="success">Compte du Club relié</Badge>{" "}
                  <span className="text-muted">
                    {conn.lastSyncAt
                      ? `Dernière lecture le ${stamp(conn.lastSyncAt)}.`
                      : "Première lecture en attente."}
                  </span>
                </>
              ) : (
                <>
                  <Badge>Compte du Club non relié</Badge>{" "}
                  <span className="text-muted">Il se relie dans Réglages › Connexions.</span>
                </>
              )}
            </p>
            {conn.connected && conn.lastError && (
              <div className="mt-3">
                <Alert tone="warning" title="Dernière lecture en échec">
                  {conn.lastError}
                </Alert>
              </div>
            )}
            {hasPermission(s.ctx, "reservations.settings") && (
              <LienIci
                href="/administration/connexions#cx-club"
                className="mt-2 inline-flex min-h-11 items-center text-sm text-accent underline"
              >
                Ouvrir Connexions
              </LienIci>
            )}
          </Card>
          {list.stats.toValidate > 0 && (
            <Alert tone="warning" title={`${pluriel(list.stats.toValidate, "fiche")} à valider sous 48 h`}>
              La validation se fait sur le site du Club, avec le bouton «&nbsp;OK&nbsp;» de chaque fiche. ALTAIR ne
              valide jamais à votre place.
            </Alert>
          )}
        </div>
      </div>
    </>
  );
}
