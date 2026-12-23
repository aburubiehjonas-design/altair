import type { Metadata } from "next";
import QRCode from "qrcode";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { MODULE_ACCESS_LABEL, moduleAccessOf } from "@/lib/auth/module-roles";
import { normalizePacks } from "@/lib/modules/packs";
import { encryptionAvailable } from "@/lib/auth/secret-box";
import { getSecurityStatus, pendingTotp } from "@/lib/services/account/account";
import { Alert, Badge, PageHeader } from "@/components/ui/primitives";
import { SettingsDisclosure, SettingsGroup, SettingsLink, SettingsPage } from "@/components/ui/settings-list";
import {
  AtSign,
  Bell,
  Download,
  History,
  KeyRound,
  LayoutGrid,
  MonitorSmartphone,
  Plug,
  ShieldCheck,
  Smartphone,
  Store,
  Users,
} from "lucide-react";
import { hasPermission } from "@/lib/auth/permissions";
import { listAdminDevices } from "@/lib/services/platform/admin-devices";
import { listEstablishments } from "@/lib/services/account/structure";
import { PACKS, pathHidden, viewOf } from "@/lib/modules/packs";
import { InstallCard } from "@/components/shell/install-hint";
import { AccountSubNav } from "@/components/shell/account-sub-nav";
import { DisableMfa, EnrollMfa, LoginForm, PasswordForm, RegenerateCodes } from "./forms";
import { mfaAvailableFor } from "@/lib/auth/permissions";
import { accountOverview } from "@/lib/services/account/my-account";
import { LogoutButton, MyDataGroup, NameRow, OtherDevicesRow } from "./compte-lignes";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Mon compte" };

const fmt = (d: Date | null) =>
  d
    ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris" }).format(d)
    : "Jamais";

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ secours?: string; "2fa"?: string }>;
}) {
  const s = await requirePage();
  const sp = await searchParams;
  const secours = sp.secours;
  const forced = sp["2fa"] === "obligatoire";
  const st = await getSecurityStatus(s.user.id);
  const account = await accountOverview(s.user.id, s.sessionId);
  const canEncrypt = encryptionAvailable();
  // Compte administrateur de la plateforme : code obligatoire à chaque connexion (ADR-2FA-ADMIN), même si ALTAIR_MFA est coupé.
  const adminMfa = s.user.platformAdmin;
  const mfaOn = mfaAvailableFor(adminMfa);
  const devices = adminMfa ? await listAdminDevices(s.user.id, s.sessionId) : null;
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

  const view = viewOf(s.org);
  const openPacks = PACKS.filter((p) => view.packs.includes(p.code) && !pathHidden(p.dashboard, view)).map(
    (p) => p.label,
  );
  const console_ = s.org.isTest && s.user.platformAdmin;
  const canStructure = !console_ && hasPermission(s.ctx, "structure.view");
  const ests = canStructure ? await listEstablishments(s.ctx) : [];
  const myModules = moduleAccessOf(
    s.ctx.permissions ?? new Set(ROLE_PERMISSIONS[s.ctx.role]),
    normalizePacks(s.org.modulePacks),
  ).filter((m) => m.level !== "aucun");
  const initials =
    st.displayName
      .split(/\s+/)
      .map((w) => w.match(/\p{L}/u)?.[0]?.toUpperCase())
      .filter(Boolean)
      .slice(0, 2)
      .join("") || "?";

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

        {/* Identité en une ligne : pastille, nom, e-mail, rôle (v0.636.1, demande de Jonas du 19/12). */}
        <section
          className="flex items-start gap-4 rounded-[var(--radius-card)] border border-border bg-surface p-4 sm:items-center sm:p-5 shadow-xs"
          data-identity
        >
          <span
            aria-hidden
            className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-accent text-lg font-semibold text-white"
          >
            {initials}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-lg font-semibold leading-tight text-fg [overflow-wrap:anywhere]">{st.displayName}</p>
            <p className="text-sm text-muted [overflow-wrap:anywhere]">{st.email}</p>
            <p className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {s.ctx.role !== "module" && (
                <Badge tone="accent" className="max-w-full !whitespace-normal">
                  {ROLE_LABEL[s.ctx.role]}
                </Badge>
              )}
              <Badge className="max-w-full !whitespace-normal">{s.org.name}</Badge>
              {s.user.platformAdmin && <Badge tone="info">Administrateur ALTAIR</Badge>}
            </p>
            {/* Audit rôles RO-09 (21/12) : chacun voit ce que son accès lui ouvre, module par module. */}
            <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted" data-my-access>
              {s.ctx.role === "owner" ? (
                <span>Tous les droits, sur tous les établissements.</span>
              ) : (
                <>
                  <span>Mes accès :</span>
                  {myModules.length ? (
                    myModules.map((m) => (
                      <Badge key={m.code} tone={m.tone} className="max-w-full !whitespace-normal">
                        {m.label} · {MODULE_ACCESS_LABEL[m.level].toLowerCase()}
                      </Badge>
                    ))
                  ) : (
                    <span>aucun module</span>
                  )}
                  <span>
                    {s.ctx.establishmentIds === null
                      ? "· tous les établissements"
                      : `· ${pluriel(s.ctx.establishmentIds.length, "établissement")}`}
                  </span>
                </>
              )}
            </p>
          </div>
        </section>

        <SettingsGroup title="Connexion" hint={`Dernière connexion : ${fmt(st.lastLoginAt)}`} data-login-group>
          <SettingsDisclosure
            icon={AtSign}
            label="E-mail et nom d'utilisateur"
            hint={st.username ? `${st.email} · ${st.username}` : st.email}
            data-login-card
          >
            <LoginForm email={st.email} username={st.username} />
          </SettingsDisclosure>
          <NameRow name={st.displayName} employee={account.employee} />
          <SettingsDisclosure
            icon={KeyRound}
            label="Mot de passe"
            hint={
              st.passwordChangedAt ? `Modifié le ${fmt(st.passwordChangedAt)}` : "Jamais modifié depuis la création"
            }
            data-password-card
          >
            <PasswordForm />
          </SettingsDisclosure>
          {mfaOn && (
            <SettingsDisclosure
              icon={ShieldCheck}
              label="Double authentification"
              hint={
                st.totpEnabledAt
                  ? `Active depuis le ${fmt(st.totpEnabledAt)}`
                  : adminMfa
                    ? "Obligatoire pour le compte administrateur"
                    : "Inactive"
              }
              value={st.totpEnabledAt ? <Badge tone="success">Active</Badge> : <Badge tone="warning">Inactive</Badge>}
              open={forced && !st.totpEnabledAt}
              data-mfa-card
            >
              {!canEncrypt ? (
                <Alert tone="danger" title="Indisponible sur ce serveur">
                  La clé de chiffrement ALTAIR_ENCRYPTION_KEY n&apos;est pas configurée. Elle est créée automatiquement
                  au prochain déploiement.
                </Alert>
              ) : st.totpEnabledAt ? (
                <div className="space-y-5">
                  <div>
                    <p className="mb-2 text-meta font-medium text-fg">
                      Codes de secours : <span className="num">{st.recoveryCodesRemaining}</span> restant
                      {st.recoveryCodesRemaining > 1 ? "s" : ""} sur 10
                    </p>
                    <RegenerateCodes />
                  </div>
                  <div className="border-t border-border pt-4">
                    <p className="mb-2 text-meta font-medium text-fg">
                      {adminMfa ? "Changer de téléphone" : "Désactiver la double authentification"}
                    </p>
                    {adminMfa && (
                      <p className="mb-2 text-xs text-muted">
                        Le code reste obligatoire : après la désactivation, ALTAIR vous demande aussitôt de scanner un
                        nouveau QR code avec le nouveau téléphone.
                      </p>
                    )}
                    <DisableMfa />
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-muted">
                    En plus du mot de passe, un code à 6 chiffres généré par votre téléphone sera demandé à chaque
                    connexion.
                  </p>
                  <EnrollMfa pending={pendingQr} />
                </div>
              )}
            </SettingsDisclosure>
          )}
          <OtherDevicesRow account={account} />
          {devices && (
            <SettingsLink
              href="/profil/appareils"
              icon={MonitorSmartphone}
              label="Appareils connectés"
              hint={
                devices.connected.length > 1
                  ? `${pluriel(devices.connected.length, "appareil")} connectés maintenant`
                  : "Seulement cet appareil"
              }
              data-devices-link
            />
          )}
          <SettingsLink
            href="/notifications/preferences"
            icon={Bell}
            label="Mes notifications"
            hint="Ce que je reçois, pour tous mes restaurants"
          />
        </SettingsGroup>

        {!console_ && (
          <SettingsGroup title="Mon établissement" data-establishment-group>
            {canStructure && (
              <SettingsLink
                href="/administration"
                icon={Store}
                label="Mes restaurants"
                hint={
                  ests.length
                    ? ests.map(({ e }) => e.name).join(", ")
                    : "Sociétés, restaurants, adresses, mentions employeur"
                }
                value={ests.length ? pluriel(ests.length, "restaurant") : undefined}
              />
            )}
            {hasPermission(s.ctx, "members.manage") && (
              <SettingsLink
                href="/administration/membres"
                icon={Users}
                label="Équipe et accès"
                hint="Qui se connecte, et à quoi"
              />
            )}
            {/* Audit du 23/12 (CO-02) : la page Modules demande le droit de voir la structure. */}
            {canStructure && (
              <SettingsLink
                href="/administration/modules"
                icon={LayoutGrid}
                label="Modules"
                hint={openPacks.length ? openPacks.join(", ") : "Réglages de chaque module"}
              />
            )}
            <SettingsLink
              href="/administration/connexions"
              icon={Plug}
              label="Connexions"
              hint="Google, Facebook, Instagram, Pennylane"
            />
            {hasPermission(s.ctx, "audit.view") && (
              <SettingsLink
                href="/administration/journal"
                icon={History}
                label="Journal et données"
                hint="Qui a fait quoi, export de mes données"
              />
            )}
          </SettingsGroup>
        )}

        <MyDataGroup account={account} />

        <SettingsGroup title="Sur mon téléphone" data-install-group>
          <SettingsDisclosure
            icon={Smartphone}
            label="ALTAIR sur mon téléphone"
            hint="Gratuit, en plein écran comme une application"
            data-install-card
          >
            <InstallCard qrSvg={installQr} />
          </SettingsDisclosure>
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
