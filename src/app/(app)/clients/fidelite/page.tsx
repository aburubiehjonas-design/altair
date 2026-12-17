import type { Metadata } from "next";
import Link from "next/link";
import { Gift, Star } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { MAX_VISITS_PER_REWARD, MIN_VISITS_PER_REWARD } from "@/lib/loyalty/rules";
import { loyaltyOverview } from "@/lib/services/marketing/loyalty";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { redeemRewardAction, saveLoyaltyProgramAction } from "../actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Fidélité" };
const btn =
  "inline-flex h-12 items-center justify-center rounded-btn px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 lg:h-10";
const fmt = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(
    new Date(`${iso}T12:00:00Z`),
  );

export default async function LoyaltyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("customers.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const manage = hasPermission(s.ctx, "customers.manage");
  const today = todayParis();
  const est = scope.establishments.find((e) => e.id === scope.selection);
  if (!est)
    return (
      <>
        <PageHeader eyebrow="ALTAIR Clientèle" title="Programme de fidélité" />
        <EmptyState title="Aucun établissement accessible">Le programme se règle par établissement.</EmptyState>
      </>
    );
  const o = await loyaltyOverview(s.ctx, est.id, today);
  const p = o.program;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Clientèle"
        title="Programme de fidélité"
        description={`${est.name} · une récompense toutes les N visites. Les visites viennent des réservations honorées (client arrivé ou servi) ; rien n'est envoyé au client.`}
      />
      {scope.establishments.length > 1 && (
        <nav aria-label="Établissement" className="mb-4 flex flex-wrap gap-2">
          {scope.establishments.map((e) => (
            <Link
              key={e.id}
              href={`/clients/fidelite?e=${e.id}`}
              className={`rounded-full border px-3 py-1.5 text-sm font-medium ${e.id === est.id ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
            >
              {e.name}
            </Link>
          ))}
        </nav>
      )}
      {p && !p.active && (
        <div className="mb-4">
          <Alert
            tone="warning"
            title="Programme en pause : les visites continuent d'être comptées, mais aucune récompense ne peut être remise et les segments de campagne « fidélité » sont vides."
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-6">
          {o.totals && (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {(
                [
                  ["Membres", o.totals.members, "au moins une visite comptée"],
                  ["Récompenses à offrir", o.totals.rewardsAvailable, "disponibles maintenant"],
                  ["À une visite", o.totals.oneVisitAway, "de leur prochaine récompense"],
                  ["Remises en 30 jours", o.totals.rewardsLast30Days, "récompenses offertes"],
                ] as [string, number, string][]
              ).map(([k, v, h]) => (
                <Card key={k}>
                  <p className="text-xs font-medium text-muted">{k}</p>
                  <p
                    className="num mt-2.5 text-h2 font-bold leading-none tracking-[-0.035em] text-fg"
                    data-loyalty-total={k}
                  >
                    {v}
                  </p>
                  <p className="mt-2 text-xs text-muted">{h}</p>
                </Card>
              ))}
            </div>
          )}
          {!p ? (
            <EmptyState title="Pas encore de programme de fidélité">
              Choisissez le nombre de visites et la récompense : les clients déjà venus depuis la date de départ sont
              comptés automatiquement.
            </EmptyState>
          ) : o.members.length === 0 ? (
            <EmptyState title="Aucun membre pour l'instant">
              Les clients apparaissent ici dès leur première visite honorée depuis le {fmt(p.startsOn)}.
            </EmptyState>
          ) : (
            <Card className="p-0">
              <div className="px-4 pt-4">
                <CardTitle hint={`${p.visitsPerReward} visites = ${p.rewardLabel}`}>Membres</CardTitle>
              </div>
              <ul className="divide-y divide-border">
                {o.members.slice(0, 300).map((m) => {
                  const name = [m.firstName, m.lastName].filter(Boolean).join(" ");
                  return (
                    <li
                      key={m.customerId}
                      className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"
                      data-member={name}
                    >
                      <Link href={`/clients/${m.customerId}`} className="min-w-[12rem] flex-1 hover:text-accent">
                        <span className="block font-medium">
                          {name}
                          {m.vip && <Star className="ml-1 inline h-3.5 w-3.5 text-accent" aria-label="VIP" />}
                        </span>
                        <span className="block text-xs text-muted">
                          {pluriel(m.visits, "visite")}
                          {m.adjustments ? ` · ajustement ${m.adjustments > 0 ? "+" : ""}${m.adjustments}` : ""}
                          {m.rewards ? ` · ${pluriel(m.rewards, "récompense")} déjà remise(s)` : ""}
                        </span>
                      </Link>
                      <span className="w-28" aria-label={`${m.state.progress} visites sur ${p.visitsPerReward}`}>
                        <span className="block h-2 overflow-hidden rounded-full bg-surface-3">
                          <span
                            className="block h-full rounded-full bg-accent"
                            style={{ width: `${Math.round((m.state.progress * 100) / p.visitsPerReward)}%` }}
                          />
                        </span>
                        <span className="num block text-xs text-muted">
                          {m.state.progress} / {p.visitsPerReward}
                        </span>
                      </span>
                      {m.state.available > 0 ? (
                        <Badge tone="success">
                          <Gift className="mr-0.5 inline h-3 w-3" aria-hidden />
                          {m.state.available} à offrir
                        </Badge>
                      ) : (
                        <Badge tone="neutral">encore {m.state.toNext}</Badge>
                      )}
                      {manage && p.active && m.state.available > 0 && (
                        <ActionForm
                          action={redeemRewardAction}
                          hidden={{ establishmentId: est.id, customerId: m.customerId }}
                          submit="Remettre"
                          buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
                          confirm={`Remettre « ${p.rewardLabel} » à ${name} ?`}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
              {o.members.length > 300 && (
                <p className="px-4 pb-4 text-xs text-muted">300 premiers membres affichés sur {o.members.length}.</p>
              )}
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card>
            <h2 className="mb-1 text-body font-semibold text-fg">Règle du programme</h2>
            {manage ? (
              <ActionForm
                action={saveLoyaltyProgramAction}
                hidden={{ establishmentId: est.id }}
                submit={p ? "Enregistrer la règle" : "Lancer le programme"}
                buttonClass={`${btn} w-full bg-accent text-white shadow-accent hover:bg-accent-strong`}
              >
                <div>
                  <Label htmlFor="l-n" required>
                    Nombre de visites pour une récompense
                  </Label>
                  <Input
                    id="l-n"
                    name="visitsPerReward"
                    type="number"
                    inputMode="numeric"
                    min={MIN_VISITS_PER_REWARD}
                    max={MAX_VISITS_PER_REWARD}
                    step={1}
                    required
                    defaultValue={p?.visitsPerReward ?? 10}
                  />
                </div>
                <div>
                  <Label htmlFor="l-r" required>
                    Récompense
                  </Label>
                  <Input
                    id="l-r"
                    name="rewardLabel"
                    required
                    minLength={3}
                    maxLength={80}
                    defaultValue={p?.rewardLabel ?? ""}
                    placeholder="Ex. Dessert offert, Coupe de champagne"
                  />
                </div>
                <div>
                  <Label htmlFor="l-d" required>
                    Visites comptées à partir du
                  </Label>
                  <Input id="l-d" name="startsOn" type="date" required defaultValue={p?.startsOn ?? today} />
                  <p className="mt-1 text-xs text-muted">
                    Une date passée reprend l&apos;historique des réservations honorées.
                  </p>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="active"
                    value="1"
                    defaultChecked={p?.active ?? true}
                    className="h-5 w-5"
                  />
                  Programme actif
                </label>
                <p className="text-xs text-muted">
                  Changer le nombre de visites s&apos;applique aux soldes en cours ; les récompenses déjà remises
                  restent comptées pour le nombre de visites exigé ce jour-là.
                </p>
              </ActionForm>
            ) : p ? (
              <p className="text-sm">
                {p.visitsPerReward} visites = <b>{p.rewardLabel}</b>, visites comptées depuis le {fmt(p.startsOn)}.
              </p>
            ) : (
              <p className="text-sm text-muted">Un responsable peut lancer le programme.</p>
            )}
          </Card>
          <Card>
            <h2 className="mb-1 text-body font-semibold text-fg">Faire revenir les membres</h2>
            <p className="text-sm text-muted">
              Dans Marketing, les segments « Récompense de fidélité à offrir » et « À une visite d&apos;une récompense »
              ciblent ces clients, s&apos;ils ont donné leur accord e-mail.
            </p>
            {hasPermission(s.ctx, "marketing.manage") && (
              <Link href="/marketing/nouvelle" className="mt-2 inline-block text-sm text-accent hover:underline">
                Préparer une campagne
              </Link>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
