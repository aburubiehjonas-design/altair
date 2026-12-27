import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Label } from "@/components/ui/primitives";
import { PasswordInput } from "@/components/ui/password-input";
import { removeMemberAction, transferOwnershipAction } from "../../member-actions";
import { devicesAddedBy } from "@/lib/services/account/tablets";
import { small, type Member } from "./commun";

/** Transfert de la direction et suppression du membre, à part en bas de la page. */
export function DangerCard({
  m,
  isOwner,
  devices,
}: {
  m: Member;
  isOwner: boolean;
  devices: Awaited<ReturnType<typeof devicesAddedBy>>;
}) {
  return (
    <Card className="border-danger/25" data-member-danger>
      <CardTitle hint="Un mot de passe ou une confirmation est demandé avant.">Transférer ou supprimer</CardTitle>
      <div className="flex flex-wrap gap-3">
        {/* UX-002 (v0.413) : transférer la direction en un clic à un membre déjà connecté ; mot de passe redemandé (C18-048). */}
        {isOwner && m.customizable && !!m.lastLoginAt && !m.hidden && (
          <details className="group w-full sm:w-auto sm:open:w-full" data-transfer>
            <summary className={`${small} w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
              Lui transférer la direction
            </summary>
            <ActionForm
              action={transferOwnershipAction}
              hidden={{ id: m.id }}
              submit="Transférer"
              pending="Transfert…"
              className="mt-3 max-w-sm space-y-3"
              buttonClass={small}
              confirm={`${m.name} devient propriétaire du compte ; vous restez administrateur. Vous serez déconnecté. Continuer ?`}
            >
              <div>
                <Label htmlFor="transfer-password" required>
                  Votre mot de passe
                </Label>
                <PasswordInput id="transfer-password" name="password" autoComplete="current-password" required />
              </div>
            </ActionForm>
          </details>
        )}
        {m.editable && (
          <ActionForm
            action={removeMemberAction}
            hidden={{ id: m.id, from: "fiche" }}
            submit="Supprimer le membre"
            pending="Suppression…"
            className="space-y-0"
            buttonClass="inline-flex h-10 items-center rounded-btn border border-danger/25 bg-surface px-4 text-sm font-semibold text-danger shadow-xs hover:bg-danger/8"
            confirm={`Supprimer ${m.name} des membres ? La personne ne pourra plus se connecter à ce compte. Son historique (journal, documents) est conservé.`}
          >
            {devices.length > 0 && (
              <div className="mb-3 max-w-xl space-y-2 text-sm" data-member-devices>
                <p className="text-warning">
                  {devices.length > 1 ? "Ces appareils s'arrêteront" : "Cet appareil s'arrêtera"} avec son accès :{" "}
                  {devices.map((d) => d.name).join(", ")}.
                </p>
                {devices.some((d) => d.mayKeep) && (
                  <label className="flex items-start gap-2">
                    <input type="checkbox" name="keepDevices" className="h-5 w-5 shrink-0 accent-[var(--accent)]" />
                    <span>Les garder en service, à mon nom. À éviter pour un appareil que la personne emporte.</span>
                  </label>
                )}
              </div>
            )}
          </ActionForm>
        )}
      </div>
    </Card>
  );
}
