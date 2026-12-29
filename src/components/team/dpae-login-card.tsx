import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import type { DpaeLoginView, DpaeMandateView } from "@/lib/services/team/dpae-login";
import {
  acceptDpaeMandateAction,
  deleteDpaeLoginAction,
  revokeDpaeMandateAction,
  saveDpaeLoginAction,
  testDpaeLinkAction,
} from "@/app/(app)/equipe/employeur/actions";

const quiet =
  "rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-semibold text-muted shadow-xs hover:border-accent hover:text-accent";
const quietDanger =
  "rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-semibold text-muted shadow-xs hover:border-danger hover:text-danger";

/**
 * Envoi des DPAE à l'URSSAF. Quand le compte concentrateur d'ALTAIR est posé sur le serveur, le restaurant l'autorise en un
 * clic (aucun mot de passe) ; son propre espace urssaf.fr reste possible, replié dessous.
 */
export function DpaeLoginCard(props: {
  establishmentId: string;
  login: DpaeLoginView;
  mandate: DpaeMandateView;
  defaultSiret: string | null;
  defaultNom?: string | null;
  defaultPrenom?: string | null;
}) {
  const { mandate, login, establishmentId } = props;
  const test = (login.configured || (mandate.available && mandate.active)) && (
    <ActionForm
      action={testDpaeLinkAction}
      hidden={{ establishmentId }}
      submit="Tester la connexion"
      pending="Connexion à l'URSSAF…"
      buttonClass={quiet}
    />
  );
  if (!mandate.available)
    return (
      <div className="space-y-4">
        <OwnLogin {...props} />
        {test}
      </div>
    );
  return (
    <div className="space-y-5">
      <Mandate {...props} />
      {test}
      <details open={login.configured}>
        <summary className="cursor-pointer text-meta font-medium text-accent hover:underline">
          Utiliser plutôt mon propre espace urssaf.fr
        </summary>
        <div className="mt-3">
          <OwnLogin {...props} />
        </div>
      </details>
    </div>
  );
}

function Mandate({
  establishmentId,
  login,
  mandate,
  defaultSiret,
  defaultNom,
  defaultPrenom,
}: Parameters<typeof DpaeLoginCard>[0]) {
  const id = (k: string) => `dpae-m-${k}-${establishmentId.slice(0, 8)}`;
  const real = mandate.mode === "reel" && !mandate.serverTest;
  return (
    <div className="space-y-4" data-dpae-mandat>
      <p className="text-meta text-muted">
        ALTAIR transmet vos DPAE à l&apos;URSSAF avec son propre compte :{" "}
        <strong className="text-fg">aucun mot de passe à donner</strong>. Vous restez le déclarant, et rien ne part sans
        votre clic sur « Envoyer la DPAE » dans la fiche d&apos;un salarié.
      </p>
      <p className="text-meta text-muted">
        L&apos;établissement doit être inscrit sur <strong className="text-fg">urssaf.fr</strong> : indiquez exactement
        le nom et le prénom de la personne inscrite (urssaf.fr, « Mon profil »).
      </p>
      <p className="text-sm" data-dpae-mandat-status>
        {login.configured ? (
          <span className="font-semibold text-muted">
            Votre propre espace urssaf.fr est relié : c&apos;est lui qui est utilisé.
          </span>
        ) : mandate.outdated ? (
          <span className="font-semibold text-warning" data-dpae-mandat-perime>
            À autoriser à nouveau : votre accord porte sur le SIRET {mandate.siret}, qui n&apos;est plus celui du
            restaurant. Aucune DPAE ne part d&apos;ici là.
          </span>
        ) : mandate.active ? (
          <span className="font-semibold text-success">
            Autorisé
            {mandate.acceptedAt
              ? ` le ${mandate.acceptedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}`
              : ""}{" "}
            · SIRET {mandate.siret} · {real ? "envoi réel" : "mode essai (rien n'est enregistré à l'URSSAF)"}
          </span>
        ) : (
          <span className="font-semibold text-warning">Pas encore autorisé : la DPAE ne peut pas partir.</span>
        )}
      </p>
      {mandate.active && mandate.mode === "reel" && mandate.serverTest && (
        <p className="text-meta text-muted">
          ALTAIR est encore en phase d&apos;essai avec l&apos;URSSAF : vos DPAE restent des essais. Déclarez vos
          embauches sur urssaf.fr en attendant.
        </p>
      )}
      <ActionForm
        key={`dpae-m-${establishmentId}`}
        action={acceptDpaeMandateAction}
        hidden={{ establishmentId }}
        submit={mandate.active && !mandate.outdated ? "Mettre à jour" : "Autoriser ALTAIR"}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor={id("nom")} required>
              Nom de l&apos;inscrit urssaf.fr
            </Label>
            <Input id={id("nom")} name="nom" defaultValue={mandate.nom ?? defaultNom ?? ""} required />
          </div>
          <div>
            <Label htmlFor={id("prenom")} required>
              Prénom de l&apos;inscrit urssaf.fr
            </Label>
            <Input id={id("prenom")} name="prenom" defaultValue={mandate.prenom ?? defaultPrenom ?? ""} required />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor={id("mode")}>Envoi</Label>
            <Select id={id("mode")} name="mode" aria-describedby={id("mode-aide")} defaultValue={mandate.mode}>
              <option value="essai">Essai, rien n&apos;est déclaré</option>
              <option value="reel">Réel, la DPAE est déclarée</option>
            </Select>
            <p id={id("mode-aide")} className="mt-1 text-xs text-muted">
              Essai : l&apos;URSSAF contrôle la DPAE sans l&apos;enregistrer.
            </p>
          </div>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="accepted" value="1" required className="mt-1 size-4 accent-accent" />
          <span>
            J&apos;autorise ALTAIR à transmettre à l&apos;URSSAF, au nom de l&apos;établissement
            {defaultSiret ? ` (SIRET ${defaultSiret})` : ""}, les DPAE que j&apos;envoie depuis ALTAIR, et à recevoir
            leurs accusés de réception. Je peux retirer cette autorisation à tout moment.
          </span>
        </label>
      </ActionForm>
      {mandate.active && (
        <ActionForm
          action={revokeDpaeMandateAction}
          hidden={{ establishmentId }}
          submit="Retirer l'autorisation"
          confirm="Retirer l'autorisation ? ALTAIR ne pourra plus transmettre de DPAE pour cet établissement."
          buttonClass={quietDanger}
        />
      )}
    </div>
  );
}

/**
 * Espace urssaf.fr de la société (v0.571) : chaque société relie son propre espace urssaf.fr. Le mot de passe est gardé chiffré et
 * n'est jamais réaffiché ; champ vide = mot de passe inchangé. Essai par défaut, « réel » quand la société le décide.
 */
function OwnLogin({
  establishmentId,
  login,
  defaultSiret,
  defaultNom,
  defaultPrenom,
}: Parameters<typeof DpaeLoginCard>[0]) {
  const id = (k: string) => `dpae-${k}-${establishmentId.slice(0, 8)}`;
  return (
    <div className="space-y-4" data-dpae-login>
      <p className="text-meta text-muted">
        Les identifiants de <strong className="text-fg">votre espace en ligne urssaf.fr</strong> (ceux de l&apos;abonné
        qui déclare les embauches de la société). ALTAIR s&apos;en sert uniquement quand vous cliquez sur « Envoyer la
        DPAE » dans la fiche d&apos;un salarié. Le mot de passe est gardé chiffré et n&apos;est jamais réaffiché.
      </p>
      <p className="text-sm" data-dpae-login-status>
        {login.configured ? (
          <span className="font-semibold text-success">
            Relié · {login.mode === "reel" ? "envoi réel" : "mode essai (rien n'est enregistré à l'URSSAF)"}
          </span>
        ) : (
          <span className="font-semibold text-warning">Pas encore relié : la DPAE ne peut pas partir.</span>
        )}
      </p>
      <ActionForm
        key={`dpae-${establishmentId}-${login.configured ? "1" : "0"}`}
        action={saveDpaeLoginAction}
        hidden={{ establishmentId }}
        submit={login.configured ? "Mettre à jour" : "Relier mon espace urssaf.fr"}
        large
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor={id("siret")} required>
              SIRET de l&apos;abonné
            </Label>
            <Input
              id={id("siret")}
              name="siret"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={login.siret ?? defaultSiret ?? ""}
              required
            />
          </div>
          <div>
            <Label htmlFor={id("mode")}>Envoi</Label>
            <Select id={id("mode")} name="mode" aria-describedby={id("mode-aide")} defaultValue={login.mode}>
              <option value="essai">Essai, rien n&apos;est déclaré</option>
              <option value="reel">Réel, la DPAE est déclarée</option>
            </Select>
            <p id={id("mode-aide")} className="mt-1 text-xs text-muted">
              Essai : l&apos;URSSAF contrôle la DPAE sans l&apos;enregistrer.
            </p>
          </div>
          <div>
            <Label htmlFor={id("nom")} required>
              Nom
            </Label>
            <Input id={id("nom")} name="nom" autoComplete="off" defaultValue={login.nom ?? defaultNom ?? ""} required />
          </div>
          <div>
            <Label htmlFor={id("prenom")} required>
              Prénom
            </Label>
            <Input
              id={id("prenom")}
              name="prenom"
              autoComplete="off"
              defaultValue={login.prenom ?? defaultPrenom ?? ""}
              required
            />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor={id("pwd")} required={!login.configured}>
              Mot de passe urssaf.fr
            </Label>
            <Input
              id={id("pwd")}
              name="password"
              type="password"
              autoComplete="new-password"
              placeholder={login.configured ? "•••••••• (laisser vide pour le garder)" : ""}
              required={!login.configured}
            />
          </div>
        </div>
      </ActionForm>
      {login.configured && (
        <ActionForm
          action={deleteDpaeLoginAction}
          hidden={{ establishmentId }}
          submit="Effacer ces identifiants"
          confirm="Effacer les identifiants urssaf.fr de cette société ? Les DPAE ne pourront plus partir tant qu'ils ne sont pas saisis à nouveau."
          buttonClass={quietDanger}
        />
      )}
    </div>
  );
}
