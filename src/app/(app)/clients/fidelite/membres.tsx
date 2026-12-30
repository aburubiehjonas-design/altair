/** Programme de fidélité : la liste des membres. */
import Link from "next/link";
import { Gift, Star } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, Input } from "@/components/ui/primitives";
import { redeemRewardAction } from "../actions";
import { pluriel } from "@/lib/format/pluriel";
import { memberVisits } from "@/lib/loyalty/rules";
import { Pager } from "@/components/ui/pager";
import { btn, type Membres, type Programme } from "./commun";

/** Recherche, filtre et pages ; le lien garde la recherche en cours. */
export function ListeDesMembres({
  establishmentId,
  p,
  search,
  onlyRewards,
  liste,
  manage,
}: {
  establishmentId: string;
  p: Programme;
  /** Nom cherché. */ search: string;
  /** Seulement ceux qui ont une récompense à offrir. */ onlyRewards: boolean;
  liste: Membres;
  manage: boolean;
}) {
  const { items, total, page, pages } = liste;
  const memberHref = (over: { p?: number; f?: string; q?: string }) => {
    const u = new URLSearchParams({ e: establishmentId });
    const q = over.q ?? search,
      f = over.f ?? (onlyRewards ? "recompense" : "");
    if (q) u.set("q", q);
    if (f) u.set("f", f);
    if (over.p && over.p > 1) u.set("p", String(over.p));
    return `/clients/fidelite?${u}#membres`;
  };
  return (
    <Card className="scroll-mt-20 p-0" id="membres">
      <div className="space-y-3 px-4 pt-4">
        <CardTitle hint={`${p.visitsPerReward} visites = ${p.rewardLabel}`}>Membres</CardTitle>
        <div className="flex flex-wrap items-center gap-2 pb-3">
          <form
            action="/clients/fidelite#membres"
            className="flex w-full min-w-0 gap-2 sm:w-auto sm:flex-1"
            role="search"
          >
            <input type="hidden" name="e" value={establishmentId} />
            {onlyRewards && <input type="hidden" name="f" value="recompense" />}
            <Input
              name="q"
              type="search"
              defaultValue={search}
              placeholder="Nom du client"
              aria-label="Chercher un membre"
              className="min-w-0 flex-1 sm:max-w-64"
            />
            <button type="submit" className={`${btn} border border-border bg-surface shadow-xs hover:bg-surface-2`}>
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
          <Link href={`/clients/fidelite?e=${establishmentId}#membres`} className="text-accent underline">
            Tout afficher
          </Link>
        </p>
      )}
      <ul className="divide-y divide-border">
        {items.map((m) => (
          <LigneMembre key={m.customerId} establishmentId={establishmentId} p={p} m={m} manage={manage} />
        ))}
      </ul>
      {pages > 1 && (
        <div className="space-y-2 border-t border-border px-4 py-4">
          <Pager page={page} pages={pages} href={(n) => memberHref({ p: n })} label="Pages des membres" />
          <p className="text-center text-xs text-muted">{pluriel(total, "membre")}</p>
        </div>
      )}
    </Card>
  );
}

/** Visites, avancement et remise de la récompense. */
function LigneMembre({
  establishmentId,
  p,
  m,
  manage,
}: {
  establishmentId: string;
  p: Programme;
  m: Membres["items"][number];
  manage: boolean;
}) {
  const name = [m.firstName, m.lastName].filter(Boolean).join(" ");
  return (
    <li className="flex items-center gap-3 px-4 py-3" data-member={name}>
      {/* Au téléphone, l'avancement se range sous le nom : une ligne de 88 points au lieu de 121 (C04-463). */}
      <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
        <Link href={`/clients/${m.customerId}`} className="block min-w-0 hover:text-accent sm:flex-1">
          <span className="block font-medium wrap-anywhere">
            {name}
            {m.vip && <Star className="ml-1 inline h-3.5 w-3.5 text-accent" aria-label="VIP" />}
          </span>
          <span className="block text-xs text-muted">
            {memberVisits(m.visits, m.adjustments)}
            {m.rewards ? ` · ${pluriel(m.rewards, "récompense déjà remise", "récompenses déjà remises")}` : ""}
          </span>
        </Link>
        <div className="mt-1 flex items-center gap-3 sm:mt-0">
          <span className="w-20 sm:w-28" aria-label={`${m.state.progress} visites sur ${p.visitsPerReward}`}>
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
        </div>
      </div>
      {manage && p.active && m.state.available > 0 && (
        <ActionForm
          action={redeemRewardAction}
          className="max-w-[50%] space-y-0"
          hidden={{ establishmentId: establishmentId, customerId: m.customerId }}
          submit="Remettre"
          buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
          confirm={`Remettre « ${p.rewardLabel} » à ${name} ? ${p.visitsPerReward} visites seront retirées du solde.`}
        />
      )}
    </li>
  );
}
