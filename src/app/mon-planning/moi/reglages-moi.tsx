/** Mon espace, onglet Moi : connexion, notifications, aide et outils de travail. */
import {
  Bell,
  BellRing,
  CalendarCheck,
  CircleHelp,
  KeyRound,
  LayoutGrid,
  Lightbulb,
  PenLine,
  UserCog,
} from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { ActionForm } from "@/components/ui/action-form";
import { OwnerForm } from "@/app/(app)/profil/compte-lignes";
import { PasswordForm } from "@/app/(app)/profil/forms";
import { OpenDetails } from "./open-details";
import { testNotificationAction } from "@/app/(app)/notifications/actions";
import {
  SettingsDisclosure,
  SettingsGroup,
  SettingsLink,
  SettingsSummary,
  settingsOpenClass,
} from "@/components/ui/settings-list";
import { mySubmit } from "@/components/team/my-space/styles";

export function Connexion({
  user,
  assistance,
  toChoose,
}: {
  user: Awaited<ReturnType<typeof requirePage>>["user"];
  assistance: boolean;
  toChoose: boolean;
}) {
  return (
    <SettingsGroup title="Connexion et notifications">
      {/* Audit 360° (C18-009) : identifiant, autres appareils, données et suppression du compte, aussi pour un salarié. */}
      <SettingsLink
        href="/mon-planning/compte"
        icon={UserCog}
        label="Mon compte"
        hint="E-mail de connexion, autres appareils, mes données"
        data-mon-compte-link
      />
      {/* v0.679 (« moins de texte ») : le formulaire s'ouvre d'un toucher, au lieu de trois champs vides toujours affichés. */}
      <OpenDetails className="group scroll-mt-20" id="mot-de-passe" initial={toChoose} data-password>
        <SettingsSummary icon={KeyRound} label="Mot de passe" hint="12 caractères au moins" />
        <div className={settingsOpenClass}>
          <OwnerForm assistance={assistance}>
            <PasswordForm email={user.email} />
          </OwnerForm>
        </div>
      </OpenDetails>
      <SettingsLink
        href="/mon-planning/notifications/reglages"
        icon={Bell}
        label="Mes notifications"
        hint="Choisir ce que je reçois"
      />
      {/* AP2-10 (audit applis v0.705, v0.741) : vérifier soi-même que les notifications arrivent sur ce téléphone. */}
      <SettingsDisclosure
        icon={BellRing}
        label="Essayer les notifications"
        hint="Vérifier qu'elles arrivent sur cet appareil"
        data-test-notification
      >
        <p className="mb-3 text-sm text-muted">
          L&apos;essai arrive dans la cloche et, si vous les avez acceptées, sur cet appareil dans la minute.
        </p>
        <ActionForm
          action={testNotificationAction}
          submit="M'envoyer une notification d'essai"
          pending="Envoi…"
          buttonClass={mySubmit}
        />
      </SettingsDisclosure>
    </SettingsGroup>
  );
}

// Idées et demandes à l'équipe ALTAIR : aussi pour un compte « Mon planning » seul, même sans fiche salarié reliée.
export function AideEtIdees() {
  return (
    <SettingsGroup title="Aide">
      {/* Audit 360° (chantier 17) : ce compte n'ouvre pas la page Aide d'ALTAIR, il a la sienne. */}
      <SettingsLink
        href="/mon-planning/aide"
        icon={CircleHelp}
        label="Aide"
        hint="Mes horaires, un congé, ma fiche de paie : comment faire"
        data-mon-aide-link
      />
      <SettingsLink
        href="/idees?depuis=/mon-planning/moi"
        icon={Lightbulb}
        label="IA.LTAIR"
        hint="Une fonction qui manque, un écran à changer"
        data-idee-link
      />
    </SettingsGroup>
  );
}

export function MonTravail({ other }: { other: string | null }) {
  return (
    <SettingsGroup title="Mon travail">
      {/* v0.286 : signature tracée une fois, pour le planning et tous les documents. */}
      <SettingsLink
        href="/mon-planning/signature"
        icon={PenLine}
        tone="rh"
        label="Ma signature et mon paraphe"
        hint="Pour le planning et tous vos documents"
        data-ma-signature-link
      />
      {/* A-15 (v0.559) : disponibilités déclarées par le salarié. */}
      {/* « Mes autres outils » est caché à l'ordinateur : cette ligne y est la dernière, sans trait dessous. */}
      <div className={other ? "md:border-b-0!" : undefined}>
        <SettingsLink
          href="/mon-planning/disponibilites"
          icon={CalendarCheck}
          tone="rh"
          label="Mes disponibilités"
          hint="Les jours et heures où vous pouvez travailler"
          data-mes-disponibilites-link
        />
      </div>
      {other && (
        <div className="md:hidden">
          <SettingsLink href={other} icon={LayoutGrid} label="Mes autres outils" />
        </div>
      )}
    </SettingsGroup>
  );
}
