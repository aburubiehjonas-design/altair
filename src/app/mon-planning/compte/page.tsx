import { photoUrl } from "@/components/shell/avatar";
import Link from "next/link";
import { AtSign, KeyRound } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { getSecurityStatus } from "@/lib/services/account/account";
import { accountOverview } from "@/lib/services/account/my-account";
import { listDevices } from "@/lib/services/account/connected-devices";
import { SettingsDisclosure, SettingsGroup, SettingsPage } from "@/components/ui/settings-list";
import { LoginForm, PasswordForm } from "@/app/(app)/profil/forms";
import { LogoutButton, MyDataGroup, NameRow, PhotoRow, DevicesRow } from "@/app/(app)/profil/compte-lignes";

export const metadata = { title: "Mon compte" };

/** Compte d'un salarié dans « Mon espace » (audit 360° C18-009) : les mêmes gestes que Mon compte, sans les réglages du restaurant. */
export default async function MyAccountPage() {
  const s = await requirePage("self.view");
  const [st, account, devices] = await Promise.all([
    getSecurityStatus(s.user.id),
    accountOverview(s.user.id),
    s.assistance ? null : listDevices(s.user.id, s.sessionId),
  ]);
  return (
    <>
      <Link
        href="/mon-planning/moi"
        className="inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline"
      >
        ← Moi
      </Link>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">Mon compte</h1>
      <SettingsPage>
        <SettingsGroup title="Connexion">
          <SettingsDisclosure
            icon={AtSign}
            label="E-mail et nom d'utilisateur"
            hint={st.username ? `${st.email} · ${st.username}` : st.email}
            data-login-card
          >
            <LoginForm email={st.email} username={st.username} />
          </SettingsDisclosure>
          <PhotoRow photo={photoUrl(s.user.id, s.user.photoAt)} />
          <NameRow name={st.displayName} employee={account.employee} />
          <SettingsDisclosure icon={KeyRound} label="Mot de passe" hint="12 caractères au moins" data-password-card>
            <PasswordForm />
          </SettingsDisclosure>
          {devices && <DevicesRow connected={devices.connected.length} href="/mon-planning/compte/appareils" />}
        </SettingsGroup>
        <MyDataGroup account={account} />
        <LogoutButton />
      </SettingsPage>
    </>
  );
}
