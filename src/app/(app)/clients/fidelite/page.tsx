import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { loyaltyOverview } from "@/lib/services/marketing/loyalty";
import { todayParis } from "@/lib/web/scope";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { cardKpis, signupUrl } from "@/lib/services/marketing/loyalty-cards";
import { appleWalletConfig, googleWalletConfig } from "@/lib/wallet/config";
import { pickMembers } from "@/lib/loyalty/members";
import { lienEtablissement } from "@/lib/web/lien-etablissement";
import { ChoixRestaurant } from "@/components/ui/choix-restaurant";
import { fmt } from "./commun";
import { CarteDuClient } from "./carte";
import { ChiffresCartes, Totaux } from "./chiffres";
import { ListeDesMembres } from "./membres";
import { RegleDuProgramme } from "./regle";

export const metadata: Metadata = { title: "Fidélité" };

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
  const liste = pickMembers(o.members, { search, onlyRewards, page: sp.p });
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
      <ChoixRestaurant page="/clients/fidelite" establishments={scope.establishments} selected={est.id} />
      {p && !p.active && (
        <div className="mb-4">
          <Alert
            tone="warning"
            title="Programme en pause : les visites continuent d'être comptées, mais personne ne peut prendre de nouvelle carte, aucune récompense ne peut être remise et les segments de campagne « fidélité » sont vides."
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-6">
          {o.totals && <Totaux totals={o.totals} />}
          {k && <ChiffresCartes k={k} />}
          {!p ? (
            <EmptyState title="Pas encore de programme de fidélité">
              Choisissez le nombre de visites et la récompense : les clients déjà venus depuis la date de départ sont
              comptés automatiquement.
            </EmptyState>
          ) : o.members.length === 0 ? (
            <EmptyState title="Aucun membre pour l'instant">
              Les clients apparaissent ici dès qu&apos;ils prennent leur carte, ou dès leur première réservation honorée
              depuis le {fmt(p.startsOn)}.
            </EmptyState>
          ) : (
            <ListeDesMembres
              establishmentId={est.id}
              p={p}
              search={search}
              onlyRewards={onlyRewards}
              liste={liste}
              manage={manage}
            />
          )}
        </div>

        <div className="space-y-4">
          {p && (
            <CarteDuClient
              establishmentId={est.id}
              active={p.active}
              signup={signup}
              qr={qr}
              wallets={wallets}
              manage={manage}
            />
          )}
          <RegleDuProgramme establishmentId={est.id} p={p} today={today} manage={manage} />
          <Card>
            <h2 className="mb-1 text-lead font-semibold text-fg">Faire revenir les membres</h2>
            <p className="text-sm text-muted">
              Dans Marketing, les segments «&nbsp;Récompense de fidélité à offrir&nbsp;» et «&nbsp;À une visite
              d&apos;une récompense&nbsp;» ciblent ces clients, s&apos;ils ont donné leur accord e-mail.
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
