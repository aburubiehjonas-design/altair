import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import type { DpaeLoginView } from "@/lib/services/team/dpae-login";
import { deleteDpaeLoginAction, saveDpaeLoginAction } from "@/app/(app)/equipe/employeur/actions";

/**
 * Envoi des DPAE (v0.571) : chaque société relie son propre espace urssaf.fr. Le mot de passe est gardé chiffré et
 * n'est jamais réaffiché ; champ vide = mot de passe inchangé. Essai par défaut, « réel » quand la société le décide.
 */
export function DpaeLoginCard({
  establishmentId,
  login,
  defaultSiret,
  defaultNom,
  defaultPrenom,
}: {
  establishmentId: string;
  login: DpaeLoginView;
  defaultSiret: string | null;
  defaultNom?: string | null;
  defaultPrenom?: string | null;
}) {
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
            <Select id={id("mode")} name="mode" defaultValue={login.mode}>
              <option value="essai">Essai : l&apos;URSSAF contrôle sans enregistrer</option>
              <option value="reel">Réel : la DPAE est déclarée</option>
            </Select>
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
          buttonClass="rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-semibold text-muted shadow-xs hover:border-danger hover:text-danger"
        />
      )}
    </div>
  );
}
