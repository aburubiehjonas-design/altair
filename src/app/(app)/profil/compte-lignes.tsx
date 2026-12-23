import { Camera, Download, LogOut, MonitorSmartphone, ShieldCheck, Trash2, UserRound } from "lucide-react";
import { logoutAction } from "@/app/login/actions";
import { InstalledAppField } from "@/components/shell/installed-app-field";
import { buttonClass } from "@/components/ui/primitives";
import { SettingsDisclosure, SettingsGroup, SettingsLink } from "@/components/ui/settings-list";
import { DELETE_WORD, type AccountOverview } from "@/lib/services/account/my-account";
import { pluriel } from "@/lib/format/pluriel";
import { DeleteAccountForm, NameForm, PhotoForm } from "./compte-formulaires";

/** Lignes communes à Mon compte (/profil) et au compte d'un salarié (/mon-planning/compte), audit 360° du 23/12/2026. */
export function PhotoRow({ photo }: { photo: string | null }) {
  return (
    <SettingsDisclosure
      icon={Camera}
      label="Photo de profil"
      hint={photo ? "Vous seul la voyez" : "Aucune photo : vos initiales sont affichées"}
      data-photo-card
    >
      <PhotoForm photo={photo} />
    </SettingsDisclosure>
  );
}

export function NameRow({ name, employee }: { name: string; employee: boolean }) {
  return (
    <SettingsDisclosure icon={UserRound} label="Nom affiché" hint={name} data-name-card>
      {employee ? (
        <p className="text-sm text-muted">
          Votre nom vient de votre fiche salarié. Pour le corriger, demandez à votre responsable.
        </p>
      ) : (
        <NameForm name={name} />
      )}
    </SettingsDisclosure>
  );
}

/** Lien vers la liste des appareils, avec leur nombre. */
export function DevicesRow({ connected, href }: { connected: number; href: string }) {
  return (
    <SettingsLink
      href={href}
      icon={MonitorSmartphone}
      label="Appareils connectés"
      hint={connected > 1 ? `${pluriel(connected, "appareil")} connectés maintenant` : "Seulement cet appareil"}
      data-devices-link
    />
  );
}

export function MyDataGroup({ account }: { account: AccountOverview }) {
  return (
    <SettingsGroup title="Mes données" data-my-data-group>
      {/* Fichier : lien simple, une navigation interne ne télécharge pas. */}
      <SettingsLink
        href="/profil/mes-donnees"
        icon={Download}
        label="Télécharger mes données"
        hint="Accès, connexions et activité (Excel)"
        download
        data-my-data-link
      />
      <SettingsLink
        href="/confidentialite"
        icon={ShieldCheck}
        label="Confidentialité"
        hint="Ce qu'ALTAIR garde, pourquoi et combien de temps"
      />
      {account.deletion === "possible" && (
        <SettingsDisclosure
          icon={Trash2}
          label="Supprimer mon compte"
          hint="Définitif, mot de passe demandé"
          data-delete-account
        >
          <ul className="mb-4 list-disc space-y-1 pl-5 text-sm text-muted">
            <li>Vous perdez tout de suite l&apos;accès à ALTAIR. C&apos;est définitif.</li>
            <li>Votre e-mail, votre mot de passe, vos appareils et vos réglages sont effacés.</li>
            <li>
              Votre nom reste sur les relevés et signatures déjà faits : la loi demande au restaurant de les garder.
            </li>
            {account.employee && (
              <li>
                Votre fiche salarié reste chez votre employeur. Téléchargez d&apos;abord vos bulletins et vos contrats.
              </li>
            )}
          </ul>
          <DeleteAccountForm word={DELETE_WORD} />
        </SettingsDisclosure>
      )}
      {account.deletion === "proprietaire" && (
        <SettingsLink
          href="/administration/fermer"
          icon={Trash2}
          label="Fermer le compte du restaurant"
          hint="Pour partir seul, transférez d'abord la direction (Équipe et accès)"
          data-close-account
        />
      )}
    </SettingsGroup>
  );
}

export function LogoutButton() {
  return (
    <form action={logoutAction} data-account-logout data-deconnexion>
      <InstalledAppField />
      <button type="submit" className={`${buttonClass("secondary", "md")} w-full gap-2 sm:w-auto`}>
        <LogOut aria-hidden className="h-4 w-4" />
        Se déconnecter
      </button>
    </form>
  );
}
