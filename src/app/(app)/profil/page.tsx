import type { Metadata } from "next";
import QRCode from "qrcode";
import { headers } from "next/headers";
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
  Plug,
  ShieldCheck,
  Smartphone,
  Store,
  Users,
} from "lucide-react";
import { hasPermission } from "@/lib/auth/permissions";
import { listDevices } from "@/lib/services/account/connected-devices";
import { listEstablishments } from "@/lib/services/account/structure";
import { PACKS, pathHidden, viewOf } from "@/lib/modules/packs";
import { nomsComptesARelier } from "@/lib/modules/comptes-a-relier";
import { Avatar, photoUrl } from "@/components/shell/avatar";
import { InstallCard } from "@/components/shell/install-hint";
import { AccountSubNav } from "@/components/shell/account-sub-nav";
import { dateCompte, derniereConnexion, motDePasseModifie } from "./dates-compte";
import { DisableMfa, EnrollMfa, LoginForm, PasswordForm, RegenerateCodes } from "./forms";
import { mfaAvailableFor } from "@/lib/auth/permissions";
import { accountOverview } from "@/lib/services/account/my-account";
import { LogoutButton, MyDataGroup, NameRow, OwnerForm, PhotoRow, DevicesRow } from "./compte-lignes";
import { storeAppAllows, storeAppDesktopOnly, storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { lieux } from "@/lib/format/lieux";
import { pluriel } from "@/lib/format/pluriel";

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

  const view = viewOf(s.org);
  const comptes = nomsComptesARelier(s.ctx, view);
  const openPacks = PACKS.filter((p) => view.packs.includes(p.code) && !pathHidden(p.dashboard, view)).map(
    (p) => p.label,
  );
  const console_ = s.org.isTest && s.user.platformAdmin;
  // Renvoyé ici par une page de module faute de restaurant (C08-250) ; vérifié, pour qu'un ancien lien ne le dise pas à tort.
  const noPlace = sp.vide === "1" && !console_ && (await listEstablishments(s.ctx)).length === 0;
  const canStructure = !console_ && hasPermission(s.ctx, "structure.view");
  const ests = canStructure ? await listEstablishments(s.ctx) : [];
  const myModules = moduleAccessOf(
    s.ctx.permissions ?? new Set(ROLE_PERMISSIONS[s.ctx.role]),
    normalizePacks(s.org.modulePacks),
  ).filter((m) => m.level !== "aucun");
  // Application des stores : les pages d'un autre module y sont retirées. Un groupe sans aucune ligne ne s'affiche pas (C18-043).
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  const opens = (href: string) => !app || storeAppAllows(app, href) || storeAppDesktopOnly(app, href);
  const otherOrgs = s.orgs.filter((o) => o.id !== s.org.id);
  const structure = canStructure && opens("/administration");
  const team = hasPermission(s.ctx, "members.manage") && opens("/administration/membres");
  const modules = canStructure && opens("/administration/modules");
  const links = comptes.length > 0 && opens("/administration/connexions");
  const journal = hasPermission(s.ctx, "audit.view") && opens("/administration/journal");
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

        {noPlace && (
          <Alert tone="warning" title="Aucun restaurant ouvert pour vous">
            Les pages des modules restent donc fermées. Demandez à la direction de vous ouvrir un restaurant dans
            Réglages, Équipe et accès.
          </Alert>
        )}

        {/* Identité en une ligne : pastille, nom, e-mail, rôle (v0.636.1, demande de Jonas du 19/12). */}
        <section
          className="flex items-start gap-4 rounded-[var(--radius-card)] border border-border bg-surface p-4 sm:items-center sm:p-5 shadow-xs"
          data-identity
        >
          <Avatar initials={initials} photo={photoUrl(s.user.id, s.user.photoAt)} className="h-14 w-14 text-lg" />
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
            {/* C18-044 : le même compte ouvre plusieurs restaurants ; les accès ci-dessus sont ceux du restaurant ouvert. */}
            {otherOrgs.length > 0 && (
              <p className="mt-1.5 text-xs text-muted [overflow-wrap:anywhere]" data-other-orgs>
                Ce compte ouvre aussi : {otherOrgs.map((o) => o.name).join(", ")}.
              </p>
            )}
          </div>
        </section>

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
            <SettingsDisclosure
              icon={ShieldCheck}
              label="Double authentification"
              hint={
                st.totpEnabledAt
                  ? `Active depuis le ${dateCompte(st.totpEnabledAt)}`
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

        {!console_ && (structure || team || modules || links || journal) && (
          <SettingsGroup title="Mon établissement" data-establishment-group>
            {structure && (
              <SettingsLink
                href="/administration"
                icon={Store}
                label="Mes restaurants"
                hint={
                  ests.length
                    ? lieux(ests.map(({ e }) => e.name))
                    : "Sociétés, restaurants, adresses, mentions employeur"
                }
                value={ests.length ? pluriel(ests.length, "restaurant") : undefined}
              />
            )}
            {team && (
              <SettingsLink
                href="/administration/membres"
                icon={Users}
                label="Équipe et accès"
                hint="Qui se connecte, et à quoi"
              />
            )}
            {/* Audit du 23/12 (CO-02) : la page Modules demande le droit de voir la structure. */}
            {modules && (
              <SettingsLink
                href="/administration/modules"
                icon={LayoutGrid}
                label="Modules"
                hint={openPacks.length ? openPacks.join(", ") : "Réglages de chaque module"}
              />
            )}
            {links && (
              <SettingsLink
                href="/administration/connexions"
                icon={Plug}
                label="Connexions"
                hint={comptes.join(", ")}
              />
            )}
            {journal && (
              <SettingsLink
                href="/administration/journal"
                icon={History}
                label="Journal et données"
                hint="Qui a fait quoi, export de mes données"
              />
            )}
          </SettingsGroup>
        )}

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
