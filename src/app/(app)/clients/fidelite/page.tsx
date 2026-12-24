import { OpenedSince } from "@/components/ui/opened-since";
import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { Gift, Star } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { MAX_VISITS_PER_REWARD, MIN_VISITS_PER_REWARD } from "@/lib/loyalty/rules";
import { loyaltyOverview } from "@/lib/services/marketing/loyalty";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { openCardAction, redeemRewardAction, saveLoyaltyProgramAction, signupLinkAction } from "../actions";
import { cardKpis, signupUrl } from "@/lib/services/marketing/loyalty-cards";
import { appleWalletConfig, googleWalletConfig } from "@/lib/wallet/config";
import { pluriel } from "@/lib/format/pluriel";
import { QrScanner } from "@/components/scan/qr-scanner";
import { nombre } from "@/lib/format/nombre";
import { pickMembers } from "@/lib/loyalty/members";
import { Pager } from "@/components/ui/pager";
import { lienEtablissement } from "@/lib/web/lien-etablissement";
import { RestaurantLink } from "@/components/ui/restaurant-link";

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
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const manage = hasPermission(s.ctx, "customers.manage");
  const today = todayParis();
  const est = scope.establishments.find((e) => e.id === scope.selection);
  if (!est)
    return (
      <>
        <PageHeader eyebrow="Marketing · Clients" title="Programme de fidélité" />
        <EmptyState title="Aucun établissement accessible">Le programme se règle par établissement.</EmptyState>
      </>
    );
  const o = await loyaltyOverview(s.ctx, est.id, today);
  const p = o.program;
  const k = p ? await cardKpis(s.ctx, p, today) : null;
  const search = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const onlyRewards = sp.f === "recompense";
  const { items, total, page, pages } = pickMembers(o.members, { search, onlyRewards, page: sp.p });
  const memberHref = (over: { p?: number; f?: string; q?: string }) => {
    const u = new URLSearchParams({ e: est.id });
    const q = over.q ?? search,
      f = over.f ?? (onlyRewards ? "recompense" : "");
    if (q) u.set("q", q);
    if (f) u.set("f", f);
    if (over.p && over.p > 1) u.set("p", String(over.p));
    return `/clients/fidelite?${u}#membres`;
  };
  const signup = p?.signupCode ? signupUrl(p.signupCode) : null;
  const qr = signup ? await QRCode.toString(signup, { type: "svg", margin: 1 }) : null;
  const wallets = [appleWalletConfig() && "Apple Wallet", googleWalletConfig() && "Google Wallet"].filter(Boolean);
  // Une saisie commencée pour un restaurant ne suit jamais vers un autre.
  return (
    <Fragment key={est.id}>
      <PageHeader
        eyebrow="Marketing · Clients"
        title="Programme de fidélité"
        meta={`${est.name} · une récompense toutes les N visites, comptées par un tampon sur la carte du client (QR ou Wallet) et par ses réservations honorées.`}
      />
      {scope.establishments.length > 1 && (
        <nav aria-label="Établissement" className="mb-4 flex flex-wrap gap-2">
          {scope.establishments.map((e) => (
            <RestaurantLink
              key={e.id}
              href={`/clients/fidelite?e=${e.id}`}
              aria-current={e.id === est.id ? "true" : undefined}
              className={`inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation lg:h-8 ${e.id === est.id ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-muted hover:bg-surface-2 hover:text-fg"}`}
            >
              {e.name}
            </RestaurantLink>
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
                    {nombre(v)}
                  </p>
                  <p className="mt-2 text-xs text-muted">{h}</p>
                </Card>
              ))}
            </div>
          )}
          {k && (
            <section aria-label="Cartes de fidélité" data-card-kpis>
              <h2 className="mb-2 text-lead font-semibold text-fg">Cartes de fidélité</h2>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
                {(
                  [
                    ["Cartes", k.cards, `${k.newThisMonth} ce mois-ci`],
                    ["Actives", k.active90, "venues en 90 jours"],
                    ["Revenues", k.returning, "au moins 2 passages"],
                    ["Tampons", k.stampsThisMonth, "ce mois-ci"],
                    ["Récompenses", k.rewardsThisMonth, "remises ce mois-ci"],
                    ["Dans un Wallet", k.inWallet, "Apple ou Google"],
                  ] as [string, number, string][]
                ).map(([t, v, h]) => (
                  <Card key={t}>
                    <p className="text-xs font-medium text-muted">{t}</p>
                    <p className="num mt-2 text-h3 font-bold leading-none text-fg" data-card-kpi={t}>
                      {nombre(v)}
                    </p>
                    <p className="mt-1.5 text-xs text-muted">{h}</p>
                  </Card>
                ))}
              </div>
            </section>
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
            <Card className="scroll-mt-20 p-0" id="membres">
              <div className="space-y-3 px-4 pt-4">
                <CardTitle hint={`${p.visitsPerReward} visites = ${p.rewardLabel}`}>Membres</CardTitle>
                <div className="flex flex-wrap items-center gap-2 pb-3">
                  <form
                    action="/clients/fidelite#membres"
                    className="flex w-full min-w-0 gap-2 sm:w-auto sm:flex-1"
                    role="search"
                  >
                    <input type="hidden" name="e" value={est.id} />
                    {onlyRewards && <input type="hidden" name="f" value="recompense" />}
                    <Input
                      name="q"
                      type="search"
                      defaultValue={search}
                      placeholder="Nom du client"
                      aria-label="Chercher un membre"
                      className="min-w-0 flex-1 sm:max-w-64"
                    />
                    <button
                      type="submit"
                      className={`${btn} border border-border bg-surface shadow-xs hover:bg-surface-2`}
                    >
                      Chercher
                    </button>
                  </form>
                  <Link
                    href={memberHref({ f: onlyRewards ? "" : "recompense" })}
                    aria-pressed={onlyRewards}
                    role="button"
                    className={`inline-flex h-11 items-center rounded-full border px-3.5 text-sm lg:h-9 ${onlyRewards ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-muted hover:bg-surface-2 hover:text-fg"}`}
                  >
                    Récompense à offrir
                  </Link>
                </div>
              </div>
              {items.length === 0 && (
                <p className="px-4 pb-4 text-sm text-muted">
                  Aucun membre ne correspond.{" "}
                  <Link href={`/clients/fidelite?e=${est.id}#membres`} className="text-accent underline">
                    Tout afficher
                  </Link>
                </p>
              )}
              <ul className="divide-y divide-border">
                {items.map((m) => {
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
                          {m.adjustments > 0
                            ? ` · ${pluriel(m.adjustments, "tampon")}`
                            : m.adjustments < 0
                              ? ` · ${pluriel(-m.adjustments, "visite retirée", "visites retirées")}`
                              : ""}
                          {m.rewards
                            ? ` · ${pluriel(m.rewards, "récompense déjà remise", "récompenses déjà remises")}`
                            : ""}
                        </span>
                      </Link>
                      <span
                        className="w-20 sm:w-28"
                        aria-label={`${m.state.progress} visites sur ${p.visitsPerReward}`}
                      >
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
                          <Gift className="mr-0.5 inline h-3.5 w-3.5" aria-hidden />
                          {m.state.available} à offrir
                        </Badge>
                      ) : (
                        <Badge tone="neutral">encore {m.state.toNext}</Badge>
                      )}
                      {manage && p.active && m.state.available > 0 && (
                        <ActionForm
                          action={redeemRewardAction}
                          className="ml-auto space-y-0 sm:ml-0"
                          hidden={{ establishmentId: est.id, customerId: m.customerId }}
                          submit="Remettre"
                          buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
                          confirm={`Remettre « ${p.rewardLabel} » à ${name} ? ${p.visitsPerReward} visites seront retirées du solde.`}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
              {pages > 1 && (
                <div className="space-y-2 border-t border-border px-4 py-4">
                  <Pager page={page} pages={pages} href={(n) => memberHref({ p: n })} label="Pages des membres" />
                  <p className="text-center text-xs text-muted">{pluriel(total, "membre")}</p>
                </div>
              )}
            </Card>
          )}
        </div>

        <div className="space-y-4">
          {p && (
            <Card data-card-signup>
              <h2 className="mb-1 text-lead font-semibold text-fg">Carte de fidélité</h2>
              {qr && signup ? (
                <>
                  <p className="mb-2 text-sm text-muted">
                    À afficher au comptoir : le client scanne, s&apos;inscrit et reçoit sa carte sur son téléphone.
                  </p>
                  <div
                    className="mx-auto w-48 [&_svg]:h-auto [&_svg]:w-full"
                    role="img"
                    aria-label="QR code d'inscription"
                    dangerouslySetInnerHTML={{ __html: qr }}
                  />
                  <a href={signup} className="mt-2 block break-all text-center text-xs text-accent hover:underline">
                    {signup}
                  </a>
                </>
              ) : manage ? (
                <ActionForm
                  action={signupLinkAction}
                  hidden={{ establishmentId: est.id }}
                  submit="Créer le QR d'inscription"
                  buttonClass={`${btn} w-full bg-accent text-white shadow-accent hover:bg-accent-strong`}
                />
              ) : (
                <p className="text-sm text-muted">Un responsable peut créer le QR d&apos;inscription.</p>
              )}
              {manage && (
                <ActionForm
                  action={openCardAction}
                  submit="Ouvrir la carte"
                  className="mt-4 space-y-2 border-t border-border pt-3"
                  buttonClass={`${btn} w-full border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
                >
                  <Label htmlFor="l-card">Tamponner une carte</Label>
                  <QrScanner kind="carte" inputId="l-card" label="Scanner une carte" />
                  <Input id="l-card" name="code" required autoComplete="off" placeholder="K7QD-M2XP-9A" />
                  <p className="text-xs text-muted">
                    Scannez le QR de la carte du client avec ce téléphone ou cette tablette, ou tapez son numéro.
                  </p>
                </ActionForm>
              )}
              <p className="mt-3 text-xs text-muted" data-wallets>
                {wallets.length
                  ? `Ajout possible dans ${wallets.join(" et ")}.`
                  : "Apple Wallet et Google Wallet : bientôt (identifiants à relier)."}
              </p>
            </Card>
          )}
          <Card>
            <h2 className="mb-1 text-lead font-semibold text-fg">Règle du programme</h2>
            {manage ? (
              <ActionForm
                action={saveLoyaltyProgramAction}
                hidden={{ establishmentId: est.id }}
                submit={p ? "Enregistrer la règle" : "Lancer le programme"}
                buttonClass={`${btn} w-full bg-accent text-white shadow-accent hover:bg-accent-strong`}
              >
                {p && <OpenedSince />}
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
            <h2 className="mb-1 text-lead font-semibold text-fg">Faire revenir les membres</h2>
            <p className="text-sm text-muted">
              Dans Marketing, les segments « Récompense de fidélité à offrir » et « À une visite d&apos;une récompense »
              ciblent ces clients, s&apos;ils ont donné leur accord e-mail.
            </p>
            {hasPermission(s.ctx, "marketing.manage") && (
              <Link
                href={lienEtablissement("/marketing/nouvelle", scope.selection)}
                className="mt-2 inline-flex min-h-11 items-center text-sm text-accent hover:underline"
              >
                Préparer une campagne
              </Link>
            )}
          </Card>
        </div>
      </div>
    </Fragment>
  );
}
