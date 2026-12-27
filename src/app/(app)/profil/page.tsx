import type { Metadata } from "next";
import QRCode from "qrcode";
import { headers } from "next/headers";
import { requirePage } from "@/lib/auth/session";
import { encryptionAvailable } from "@/lib/auth/secret-box";
import { getSecurityStatus, pendingTotp } from "@/lib/services/account/account";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { SettingsDisclosure, SettingsGroup, SettingsLink, SettingsPage } from "@/components/ui/settings-list";
import { AtSign, Bell, Download, KeyRound, Smartphone } from "lucide-react";
import { hasPermission } from "@/lib/auth/permissions";
import { listDevices } from "@/lib/services/account/connected-devices";
import { listEstablishments } from "@/lib/services/account/structure";
import { photoUrl } from "@/components/shell/avatar";
import { InstallCard } from "@/components/shell/install-hint";
import { AccountSubNav } from "@/components/shell/account-sub-nav";
import { derniereConnexion, motDePasseModifie } from "./dates-compte";
import { LoginForm, PasswordForm } from "./forms";
import { mfaAvailableFor } from "@/lib/auth/permissions";
import { accountOverview } from "@/lib/services/account/my-account";
import { LogoutButton, MyDataGroup, NameRow, OwnerForm, PhotoRow, DevicesRow } from "./compte-lignes";
import { storeAppAllows, storeAppDesktopOnly, storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { pluriel } from "@/lib/format/pluriel";
import { TwoFactorRow } from "./double-authentification";
import { EstablishmentGroup } from "./etablissement";
import { Identity } from "./identite";

export const metadata: Metadata = { title: "Mon compte" };

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ secours?: string; "2fa"?: string; vide?: string }>;
}) {
  const s = await requirePage(undefined, { arret: true });
  const assisted = !!s.assistance;
  const sp = await searchParams;
  const secours = sp.secours;
  const forced = sp["2fa"] === "obligatoire";
  const st = await getSecurityStatus(s.user.id);
  const account = await accountOverview(s.user.id);
  const canEncrypt = encryptionAvailable();
  // Compte administrateur de la plateforme : code obligatoire à chaque connexion (ADR-2FA-ADMIN), même si ALTAIR_MFA est coupé.
  const adminMfa = s.user.platformAdmin;
  const mfaOn = mfaAvailableFor(adminMfa);
  // Pendant une assistance ALTAIR, les appareils du client ne sont pas montrés.
  const devices = s.assistance ? null : await listDevices(s.user.id, s.sessionId);
  const pending = st.totpPending && canEncrypt ? await pendingTotp(s.user.id) : null;
  // QR code vers Mon profil, pour ouvrir ALTAIR sur le téléphone depuis un ordinateur (adresse publique du site seulement).
  const appUrl =
    process.env.APP_URL?.replace(/\/$/, "") ||
    (process.env.ALTAIR_DOMAIN && /^[a-z0-9.-]+$/i.test(process.env.ALTAIR_DOMAIN)
      ? `https://${process.env.ALTAIR_DOMAIN}`
      : null);
  const installQr = appUrl ? await QRCode.toString(`${appUrl}/profil`, { type: "svg", margin: 1 }) : null;
  const pendingQr = pending
    ? { secret: pending.secret, qrSvg: await QRCode.toString(pending.uri, { type: "svg", margin: 1 }) }
    : null;

  const console_ = s.org.isTest && s.user.platformAdmin;
  // Renvoyé ici par une page de module faute de restaurant (C08-250) ; vérifié, pour qu'un ancien lien ne le dise pas à tort.
  const noPlace = sp.vide === "1" && !console_ && (await listEstablishments(s.ctx)).length === 0;
  const canStructure = !console_ && hasPermission(s.ctx, "structure.view");
  const ests = canStructure ? await listEstablishments(s.ctx) : [];
  // Application des stores : les pages d'un autre module y sont retirées. Un groupe sans aucune ligne ne s'affiche pas (C18-043).
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  const opens = (href: string) => !app || storeAppAllows(app, href) || storeAppDesktopOnly(app, href);
  const otherOrgs = s.orgs.filter((o) => o.id !== s.org.id);
  return (
    <>
      <AccountSubNav />
      <PageHeader eyebrow="Réglages" title="Mon compte" />
      <SettingsPage>
        {mfaOn && forced && !st.totpEnabledAt && (
          <div data-mfa-required>
            <Alert tone="warning" title="Double authentification obligatoire">
              {adminMfa ? (
                <>Le compte administrateur ALTAIR est protégé par un code à 6 chiffres à chaque connexion. Activez-la</>
              ) : (
                <>Votre organisation l&apos;impose aux comptes de direction. Activez-la</>
              )}{" "}
              ci-dessous (2 minutes avec une application comme Google Authenticator ou Authy) pour accéder au reste
              d&apos;ALTAIR.
            </Alert>
          </div>
        )}
        {mfaOn && secours && (
          <Alert tone="warning" title="Vous vous êtes connecté avec un code de secours">
            Il est maintenant inutilisable. Il vous reste {pluriel(st.recoveryCodesRemaining, "code")}. Si votre
            téléphone est perdu, désactivez puis réactivez la double authentification avec le nouveau.
          </Alert>
        )}

        {noPlace && (
          <Alert tone="warning" title="Aucun restaurant ouvert pour vous">
            Les pages des modules restent donc fermées. Demandez à la direction de vous ouvrir un restaurant dans
            Réglages, Équipe et accès.
          </Alert>
        )}

        <Identity s={s} st={st} otherOrgs={otherOrgs} />

        <SettingsGroup title="Connexion" hint={derniereConnexion(st.lastLoginAt)} data-login-group>
          <SettingsDisclosure
            icon={AtSign}
            label="E-mail et nom d'utilisateur"
            hint={st.username ? `${st.email} · ${st.username}` : st.email}
            data-login-card
          >
            <OwnerForm assistance={assisted}>
              <LoginForm email={st.email} username={st.username} />
            </OwnerForm>
          </SettingsDisclosure>
          <PhotoRow photo={photoUrl(s.user.id, s.user.photoAt)} assistance={assisted} />
          <NameRow name={st.displayName} employee={account.employee} assistance={assisted} />
          <SettingsDisclosure
            icon={KeyRound}
            label="Mot de passe"
            hint={motDePasseModifie(st.passwordChangedAt)}
            data-password-card
          >
            <OwnerForm assistance={assisted}>
              <PasswordForm email={s.user.email} />
            </OwnerForm>
          </SettingsDisclosure>
          {mfaOn && (
            <TwoFactorRow st={st} forced={forced} adminMfa={adminMfa} canEncrypt={canEncrypt} pending={pendingQr} />
          )}
          {devices && <DevicesRow connected={devices.connected.length} href="/profil/appareils" />}
          <SettingsLink
            href="/notifications/preferences"
            icon={Bell}
            label="Mes notifications"
            hint={
              otherOrgs.length ? `Ce que je reçois pour ${s.org.name}` : "Ce que je reçois, pour tous mes restaurants"
            }
          />
        </SettingsGroup>

        {!console_ && <EstablishmentGroup s={s} canStructure={canStructure} ests={ests} opens={opens} />}

        <MyDataGroup account={account} assistance={assisted} orgs={s.orgs.map((o) => o.name)} inApp={!!app} />

        <SettingsGroup title="Sur mon téléphone" data-install-group>
          {/* Déjà dans une application des stores : rien à installer (C18-043). */}
          {!app && (
            <SettingsDisclosure
              icon={Smartphone}
              label="ALTAIR sur mon téléphone"
              hint="Gratuit, en plein écran comme une application"
              data-install-card
            >
              <InstallCard qrSvg={installQr} />
            </SettingsDisclosure>
          )}
          <SettingsLink
            href="/aide/applications"
            icon={Download}
            label="Les applications ALTAIR à télécharger"
            hint="Une application par module, sur iPhone et Android"
            data-store-apps
          />
        </SettingsGroup>
        <LogoutButton />
      </SettingsPage>
    </>
  );
}
