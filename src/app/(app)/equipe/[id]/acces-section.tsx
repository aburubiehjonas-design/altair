import { ROLE_LABEL } from "@/lib/auth/permissions";
import { ActionForm } from "@/components/ui/action-form";
import { AccessPartsFields } from "@/components/team/access-parts-fields";
import { describeParts, partsFingerprint } from "@/lib/team/access-parts";
import { accessKindAction, grantAccessAction, revokeAccessAction, setPasswordAction } from "../space-actions";
import { Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { setManagerAction } from "../fiche-actions";
import { ArchiveEmployeeForm, DeleteEmployeeForm, PlanningHiddenForm } from "../contract-forms";
import { transferEmployeeAction } from "../transfer-actions";
import { PasswordField } from "./fiche-format";
import type { EmployeeView } from "./view-data";

/** Onglet Accès à ALTAIR : responsable, accès salarié, transfert, sortie. */
export function AccesSection({ v }: { v: EmployeeView }) {
  const { hiddenParts, tab, blockers, canManage, today, access, origin, hierarchy, targets, candidates, e } = v;
  // Rien pour un accès pas encore ouvert ou un compte de responsable.
  const shown = access?.linked && access.active ? partsFingerprint(access.parts) : "";
  const locked = !!access?.linked && access.active && !!access.parts && access.outOfReach;
  return (
    <>
      {tab === "acces" && (
        <div className="grid gap-6 xl:grid-cols-2">
          <Card className="xl:col-span-2" data-manager-card>
            <CardTitle hint="Sur la fiche de la personne choisie, « Responsable de N personnes » apparaît sous son nom (cliquable : la liste)">
              Responsable hiérarchique
            </CardTitle>
            {canManage && !e.archivedAt ? (
              <ActionForm
                action={setManagerAction}
                hidden={{ employeeId: e.id }}
                submit="Enregistrer"
                className="flex flex-wrap items-end gap-2 space-y-0"
                buttonClass="inline-flex h-10 items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
              >
                <div className="min-w-[min(16rem,100%)]">
                  <Label htmlFor="mgr">Responsable</Label>
                  <Select id="mgr" name="managerId" defaultValue={hierarchy.manager?.id ?? ""}>
                    <option value="">Aucun</option>
                    {candidates.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.firstName} {c.lastName} ({c.team})
                      </option>
                    ))}
                  </Select>
                </div>
              </ActionForm>
            ) : (
              <p className="text-sm">
                {hierarchy.manager ? `${hierarchy.manager.firstName} ${hierarchy.manager.lastName}` : "Aucun"}
              </p>
            )}
          </Card>
          {access && (
            <Card className="xl:col-span-2">
              <CardTitle hint="un ou plusieurs modules à cocher : le salarié ne voit que ceux-là">
                Accès salarié
              </CardTitle>
              {access.linked && access.active ? (
                <p className="mb-3 text-sm">
                  Accès ouvert pour <strong>{access.email}</strong>
                  {access.parts
                    ? ` (${describeParts(access.parts)})`
                    : access.role
                      ? ` (${ROLE_LABEL[access.role as keyof typeof ROLE_LABEL]})`
                      : ""}
                  .{" "}
                  {access.shared
                    ? "Compte partagé avec une autre organisation : la personne utilise son mot de passe habituel (« mot de passe oublié » sinon)."
                    : access.lastLoginAt
                      ? `Dernière connexion le ${access.lastLoginAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}.`
                      : access.inviteUntil
                        ? access.inviteUntil > new Date()
                          ? `Lien d'invitation valable jusqu'au ${access.inviteUntil.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}, pas encore utilisé.`
                          : `Invitation expirée le ${access.inviteUntil.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}${canManage ? " : touchez « Enregistrer » pour en envoyer une nouvelle" : ""}.`
                        : "Pas encore connecté."}
                  {access.newAccountFor &&
                    canManage &&
                    ` L'e-mail de sa fiche est maintenant ${access.newAccountFor} : touchez « Enregistrer » pour ouvrir l'accès à cette adresse et fermer l'ancien.`}
                </p>
              ) : (
                <p className="mb-3 text-sm text-muted">
                  {access.email && access.linked
                    ? `L'accès de ${access.email} est fermé. Cochez les modules qu'il peut ouvrir pour le rouvrir : ${access.newAccountFor ? `l'e-mail de sa fiche a changé, un nouveau compte sera créé pour ${access.newAccountFor}` : "s'il s'est déjà connecté, il garde son mot de passe"}.`
                    : access.email
                      ? `Le salarié n'a pas encore d'accès. Un compte sera créé pour ${access.email}, limité à son établissement. Cochez les modules qu'il peut ouvrir : il ne verra que ceux-là, et reçoit par e-mail le lien de l'application de chacun.`
                      : "Renseignez l'e-mail du salarié sur sa fiche pour lui ouvrir un accès."}
                </p>
              )}
              {canManage && !e.archivedAt && locked && (
                <p className="text-sm text-muted" data-acces-verrouille>
                  Cet accès donne des droits que vous n&apos;avez pas vous-même : demandez au propriétaire ou à la
                  direction de le changer.
                </p>
              )}
              {canManage && !e.archivedAt && !locked && (
                <div className="flex flex-wrap items-start gap-3">
                  {(!access.linked || !access.active || (!access.lastLoginAt && !access.shared)) && access.email && (
                    <ActionForm
                      action={grantAccessAction}
                      hidden={{ employeeId: e.id, shown }}
                      submit={access.linked && access.active ? "Enregistrer" : "Ouvrir l'accès"}
                      pending="Ouverture…"
                      className="min-w-0 flex-1"
                    >
                      <AccessPartsFields
                        defaults={access.linked && access.parts?.length ? access.parts : undefined}
                        origin={origin}
                        hidden={hiddenParts}
                      />
                      <PasswordField hint="Le salarié se connecte avec son e-mail et ce mot de passe (12 caractères au moins). Laissé vide : un lien d'invitation lui permet de choisir le sien." />
                    </ActionForm>
                  )}
                  {access.linked && access.active && (!!access.lastLoginAt || access.shared) && access.parts && (
                    <ActionForm
                      action={accessKindAction}
                      hidden={{ employeeId: e.id, shown }}
                      submit="Enregistrer les accès"
                      buttonClass="inline-flex h-10 items-center rounded-btn border border-border px-4 text-sm bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                      className="min-w-0 flex-1"
                    >
                      <AccessPartsFields defaults={access.parts} origin={origin} hidden={hiddenParts} />
                    </ActionForm>
                  )}
                  {access.linked &&
                    access.active &&
                    access.parts &&
                    !access.mine &&
                    !access.shared &&
                    !!access.lastLoginAt && (
                      <ActionForm
                        action={setPasswordAction}
                        hidden={{ employeeId: e.id }}
                        submit="Changer le mot de passe"
                        reset
                        buttonClass="inline-flex h-10 items-center rounded-btn border border-border px-4 text-sm bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                        className="min-w-0 flex-1"
                      >
                        <PasswordField
                          required
                          hint="Mot de passe oublié : choisissez-en un nouveau et donnez-le au salarié. Il est déconnecté de ses appareils."
                        />
                      </ActionForm>
                    )}
                  {access.linked && access.active && access.parts && !access.mine && (
                    <ActionForm
                      action={revokeAccessAction}
                      hidden={{ employeeId: e.id }}
                      submit="Retirer l'accès"
                      confirm="Retirer l'accès de ce salarié ? Il ne pourra plus se connecter."
                      buttonClass="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-danger hover:text-danger"
                    />
                  )}
                </div>
              )}
            </Card>
          )}
          {canManage && (
            <Card className="xl:col-span-2">
              <CardTitle>Effectifs</CardTitle>
              <p className="mb-3 text-xs text-muted">
                {e.archivedAt
                  ? "Ce salarié n'apparaît plus dans l'équipe ni dans le planning. Il reste dans le registre du personnel (conservation 5 ans après le départ)."
                  : "Pour un départ, enregistrez d'abord la fin du contrat dans l'onglet Contrats : la fiche sort alors des effectifs automatiquement (le jour qui suit une fin à venir). À la sortie, son accès à ALTAIR est retiré."}
              </p>
              <ArchiveEmployeeForm id={e.id} archived={!!e.archivedAt} />
              {!e.archivedAt && (
                <div className="mt-4 border-t border-border pt-4">
                  <p className="mb-2 text-xs text-muted">
                    {e.planningHidden
                      ? "Masqué du planning : il n'y apparaît que s'il a un shift ou une absence dans la semaine. Il reste dans les effectifs, le registre et la masse salariale."
                      : "Masquer du planning une personne qui reste dans les effectifs mais n'est pas planifiée (direction, absence longue…)."}
                  </p>
                  <PlanningHiddenForm id={e.id} hidden={e.planningHidden} />
                </div>
              )}
              {targets.length > 0 && (
                <div className="mt-4 border-t border-border pt-4" data-transfert>
                  <p className="mb-2 text-xs text-muted">
                    Transférer vers un autre établissement du groupe. Même compte : il change d&apos;établissement,
                    contrat inchangé. Autre société : sa fiche et son contrat sont recopiés chez le nouvel employeur à
                    partir de la date choisie, et le contrat ici se termine la veille (DPAE à faire par le nouvel
                    employeur).
                  </p>
                  <ActionForm
                    action={transferEmployeeAction}
                    hidden={{ employeeId: e.id }}
                    submit="Transférer"
                    pending="Transfert…"
                    className="grid gap-2 sm:grid-cols-[1fr_170px_auto] sm:items-end sm:space-y-0"
                    confirm={`Transférer ${e.firstName} ${e.lastName} vers l'établissement choisi ? Vérifiez l'établissement et la date avant de confirmer.`}
                  >
                    <div>
                      <Label htmlFor="tr-target" required>
                        Établissement
                      </Label>
                      <Select id="tr-target" name="targetEstablishmentId" required defaultValue="">
                        <option value="" disabled>
                          Choisir
                        </option>
                        {targets.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.sameAccount ? t.name : `${t.name} · ${t.organizationName}`}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="tr-date" required>
                        À partir du
                      </Label>
                      <Input id="tr-date" name="date" type="date" required defaultValue={today} />
                      <p className="mt-1 text-xs text-muted">
                        Même compte : la mutation prend effet tout de suite (pas de date à venir).
                      </p>
                    </div>
                  </ActionForm>
                </div>
              )}
              <div className="mt-4 border-t border-border pt-4">
                {blockers.length ? (
                  <p className="text-xs text-muted">
                    Suppression impossible ({blockers.join(", ")}) : la fiche est conservée comme la loi l&apos;exige.
                    Sortez plutôt le salarié des effectifs.
                  </p>
                ) : (
                  <>
                    <p className="mb-2 text-xs text-muted">
                      Fiche créée par erreur : aucun contrat, pointage ni document. Elle peut être supprimée
                      définitivement.
                    </p>
                    <DeleteEmployeeForm id={e.id} name={`${e.firstName} ${e.lastName}`} />
                  </>
                )}
              </div>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
