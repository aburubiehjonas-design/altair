import { photoUrl } from "@/components/shell/avatar";
import { AtSign, KeyRound } from "lucide-react";
import { headers } from "next/headers";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { requirePage } from "@/lib/auth/session";
import { getSecurityStatus } from "@/lib/services/account/account";
import { accountOverview } from "@/lib/services/account/my-account";
import { listDevices } from "@/lib/services/account/connected-devices";
import { SettingsDisclosure, SettingsGroup, SettingsPage } from "@/components/ui/settings-list";
import { derniereConnexion, motDePasseModifie } from "@/app/(app)/profil/dates-compte";
import { LoginForm, PasswordForm } from "@/app/(app)/profil/forms";
import { LogoutButton, MyDataGroup, NameRow, OwnerForm, PhotoRow, DevicesRow } from "@/app/(app)/profil/compte-lignes";
import { BackLink } from "@/components/team/my-space/back-link";

export const metadata = { title: "Mon compte" };

/** Compte d'un salarié dans « Mon espace » (audit 360° C18-009) : les mêmes gestes que Mon compte, sans les réglages du restaurant. */
export default async function MyAccountPage() {
  const s = await requirePage("self.view");
  const assisted = !!s.assistance;
  const [st, account, devices] = await Promise.all([
    getSecurityStatus(s.user.id),
    accountOverview(s.user.id),
    s.assistance ? null : listDevices(s.user.id, s.sessionId),
  ]);
  return (
    <>
      <BackLink href="/mon-planning/moi">Moi</BackLink>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">Mon compte</h1>
      <SettingsPage>
        <SettingsGroup title="Connexion" hint={derniereConnexion(st.lastLoginAt)}>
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
          {devices && <DevicesRow connected={devices.connected.length} href="/mon-planning/compte/appareils" />}
        </SettingsGroup>
        <MyDataGroup
          account={account}
          assistance={assisted}
          orgs={s.orgs.map((o) => o.name)}
          inApp={!!storeAppFromUserAgent((await headers()).get("user-agent"))}
        />
        <LogoutButton />
      </SettingsPage>
    </>
  );
}
