import { deLieu } from "@/lib/format/lieu";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { ArrowLeft, Gift } from "lucide-react";
import { canAccessEstablishment } from "@/lib/auth/permissions";
import { currentSession } from "@/lib/auth/session";
import { canStampCards, formatCode, publicCard } from "@/lib/services/marketing/loyalty-cards";
import { appleWalletConfig, googleWalletConfig } from "@/lib/wallet/config";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert } from "@/components/ui/primitives";
import { redeemAction, stampAction } from "./actions";
import { logged } from "@/lib/fallback";

export const metadata: Metadata = { title: "Ma carte de fidélité", robots: { index: false } };
export const dynamic = "force-dynamic";

const walletBtn =
  "inline-flex h-11 w-full items-center justify-center rounded-btn bg-fg px-4 text-sm font-semibold text-white hover:opacity-90";

/**
 * Carte de fidélité du client (v0.571) : tampons, QR à montrer, ajout aux Wallet. Le personnel connecté qui scanne le QR
 * voit en haut « Ajouter un tampon » et « Remettre la récompense », un retour au scanner, et pas les boutons Wallet
 * (retour de Jonas du 22/12/2026 depuis l'appli Marketing : « je scanne, je valide et hop »).
 */
export default async function CardPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { code } = await params;
  const fresh = (await searchParams).nouvelle === "1";
  const card = await publicCard(code, todayParis());
  // Vraie réponse 404 pour un numéro inconnu (audit sécurité N-10) : message dans not-found.tsx.
  if (!card) notFound();
  const s = card ? await currentSession().catch(logged("carte/[code]", null)) : null;
  // Un membre limité à un autre restaurant de la société : il voit pourquoi il ne peut pas tamponner, au lieu de boutons
  // refusés ensuite (audit 360° C11-073).
  const staff = !!card && !!s?.ctx && s.ctx.organizationId === card.organizationId && canStampCards(s.ctx);
  const allowed = staff && canAccessEstablishment(s!.ctx!, card.establishmentId);
  const qr = card ? await QRCode.toString(card.url, { type: "svg", margin: 1 }) : null;
  const apple = !!appleWalletConfig(),
    google = !!googleWalletConfig();
  return (
    <main className="relative grid min-h-dvh place-items-center px-4 py-8">
      <div className="relative w-full max-w-sm space-y-4">
        {!card || !qr ? (
          <p
            role="alert"
            className="rounded-[var(--radius-card)] border border-border bg-surface p-6 text-sm text-muted shadow-xs"
          >
            Carte de fidélité introuvable. Demandez au restaurant.
          </p>
        ) : (
          <>
            {staff && (
              <a
                href="/marketing-aujourdhui/carte"
                className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-fg"
                data-staff-back
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
                Retour au scanner
              </a>
            )}
            {!card.active && (!staff || allowed) && (
              <Alert tone="warning" title="Programme de fidélité en pause.">
                {staff
                  ? "Réactivez-le dans la fidélité pour tamponner cette carte."
                  : "Vos tampons sont gardés. Demandez au restaurant quand il reprend."}
              </Alert>
            )}
            {staff && !allowed && (
              <Alert tone="warning" title={`Carte ${deLieu(card.establishment)}.`}>
                Vous n&apos;avez pas accès à ce restaurant : son équipe ajoute les tampons.
              </Alert>
            )}
            {allowed && card.active && (
              <section
                className="space-y-3 rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs"
                data-staff-panel
              >
                <h2 className="text-lead font-semibold text-fg">Personnel</h2>
                <ActionForm
                  action={stampAction}
                  hidden={{ code: card.code }}
                  submit="Ajouter un tampon"
                  buttonClass="inline-flex h-12 w-full items-center justify-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong"
                />
                {card.available > 0 && (
                  <ActionForm
                    action={redeemAction}
                    hidden={{ code: card.code }}
                    submit={`Remettre : ${card.rewardLabel}`}
                    confirm={`Remettre « ${card.rewardLabel} » ? ${card.visitsPerReward} tampons seront retirés de la carte.`}
                    buttonClass="inline-flex h-12 w-full items-center justify-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold shadow-xs hover:bg-surface-2"
                  />
                )}
              </section>
            )}
            {fresh && !staff && <Alert tone="success" title="Votre carte est prête. Gardez-la sur votre téléphone." />}
            <section
              className="space-y-4 rounded-[var(--radius-card)] bg-navy-2 p-6 text-white shadow-card"
              data-loyalty-card-public
            >
              <div>
                <p className="text-xs uppercase tracking-[0.2em] opacity-80">Carte de fidélité</p>
                <h1 className="text-h2 font-bold">{card.establishment}</h1>
                {card.firstName && <p className="text-sm opacity-90">{card.firstName}</p>}
              </div>
              <ol
                className="grid grid-cols-5 gap-2"
                aria-label={`${card.progress} ${card.progress > 1 ? "tampons" : "tampon"} sur ${card.visitsPerReward}`}
                data-stamps={card.progress}
              >
                {Array.from({ length: card.visitsPerReward }, (_, i) => (
                  <li
                    key={i}
                    className={`grid aspect-square place-items-center rounded-full border-2 border-white/70 text-sm font-bold ${i < card.progress ? "bg-white text-navy-2" : "opacity-60"}`}
                  >
                    {i < card.progress ? "✓" : i + 1}
                  </li>
                ))}
              </ol>
              <p className="text-sm">
                <b>{card.rewardLabel}</b> au bout de {card.visitsPerReward} tampons.
              </p>
              {card.available > 0 && (
                <p
                  className="flex items-center gap-2 rounded-btn bg-white/15 px-3 py-2 text-sm font-semibold"
                  data-available
                >
                  <Gift className="h-4 w-4" aria-hidden />
                  {card.available === 1 ? "1 récompense à prendre" : `${card.available} récompenses à prendre`}
                </p>
              )}
              <div className="rounded-btn bg-white p-3 text-center text-fg">
                <div
                  className="mx-auto w-44 max-w-full [&_svg]:h-auto [&_svg]:w-full"
                  role="img"
                  aria-label="QR code de la carte"
                  dangerouslySetInnerHTML={{ __html: qr }}
                />
                <p className="num mt-1 text-sm font-semibold tracking-widest" data-card-code>
                  {formatCode(card.code)}
                </p>
                {!staff && card.active && <p className="text-xs text-muted">À montrer au personnel à chaque visite.</p>}
              </div>
            </section>
            {!staff && card.active && (apple || google) && (
              <div className="space-y-2" data-wallet-buttons>
                {apple && (
                  <a href={`/api/wallet/apple/${card.code}`} className={walletBtn}>
                    Ajouter à Apple Wallet
                  </a>
                )}
                {google && (
                  <a href={`/api/wallet/google/${card.code}`} className={walletBtn}>
                    Ajouter à Google Wallet
                  </a>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
