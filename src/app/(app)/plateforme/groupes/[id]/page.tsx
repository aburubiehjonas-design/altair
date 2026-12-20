import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Pencil, Trash2 } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { listEstablishmentGroups, listGroupableClients } from "@/lib/services/account/establishment-groups";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, Label } from "@/components/ui/primitives";
import { groupPriceListInbox, groupReceivedPriceLists } from "@/lib/services/purchasing/price-list-inbox";
import { PriceListInboxAddress } from "@/components/purchasing/price-list-inbox-address";
import {
  createGroupPriceListInboxAction,
  disableGroupPriceListInboxAction,
  addGroupManagerAction,
  deleteGroupAction,
  removeGroupManagerAction,
  renameGroupAction,
  setGroupEstablishmentsAction,
} from "../actions";
import { dateTimeFr, iconButton } from "../../tabs";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";
import { AdminCodeField } from "../../admin-code-field";
import { GroupRequestField } from "../group-request-field";
import { AdminDialog } from "../../admin-dialog";
import { pluriel } from "@/lib/format/pluriel";

export const generateMetadata = platformMetadata("Administration ALTAIR · Groupe d'établissements");
export const dynamic = "force-dynamic";

const check = "h-4 w-4 accent-[var(--color-accent)]";

/** Un groupe : ses établissements (cochés parmi tous les comptes clients) et ses gérants (un identifiant pour tous). */
export default async function GroupPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const { id } = await params;
  const [groups, clients] = await Promise.all([listEstablishmentGroups(s.user.id), listGroupableClients(s.user.id)]);
  const g = groups.find((x) => x.id === id);
  if (!g) notFound();
  const [inbox, received] = await Promise.all([
    groupPriceListInbox(s.user.id, g.id),
    groupReceivedPriceLists(s.user.id, g.id),
  ]);
  const inGroup = new Set(g.establishments.map((e) => e.id));
  // Établissement déjà dans un autre groupe : signalé (il peut appartenir à plusieurs groupes).
  const elsewhere = new Map<string, string[]>();
  for (const o of groups)
    if (o.id !== g.id) for (const e of o.establishments) elsewhere.set(e.id, [...(elsewhere.get(e.id) ?? []), o.name]);
  const orgName = new Map(clients.map((c) => [c.id, c.name]));
  return (
    <>
      <Link
        href="/plateforme/groupes"
        className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Tous les groupes
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1">
            <h2 className="text-xl font-semibold leading-tight tracking-[-0.02em] text-fg">{g.name}</h2>
            <AdminDialog
              id="renommer-groupe"
              title={`Renommer « ${g.name} »`}
              triggerLabel="Renommer le groupe"
              triggerClass="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
              trigger={<Pencil className="h-4 w-4" aria-hidden />}
            >
              <ActionForm action={renameGroupAction} hidden={{ groupId: g.id }} submit="Renommer" pending="…">
                <Label htmlFor="grp-rename">Nom du groupe</Label>
                <Input id="grp-rename" name="name" defaultValue={g.name} required minLength={2} maxLength={120} />
              </ActionForm>
            </AdminDialog>
          </div>
          <p className="mt-1 text-sm text-muted">
            {pluriel(g.establishments.length, "établissement")} ·{" "}
            {pluriel(new Set(g.establishments.map((e) => e.organizationId)).size, "compte client", "comptes clients")} ·{" "}
            {pluriel(g.managers.length, "gérant")}
          </p>
        </div>
        <ActionForm
          action={deleteGroupAction}
          hidden={{ groupId: g.id }}
          submit={
            <>
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              Supprimer le groupe
            </>
          }
          pending="…"
          buttonClass={`${iconButton} hover:border-danger hover:text-danger`}
          confirm={`Supprimer « ${g.name} » ? Ses gérants perdent les accès venus de ce groupe. Les établissements et leurs données restent.`}
        />
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <Card>
          <CardTitle hint="Cochez les établissements du groupe, même s'ils sont dans des comptes clients différents.">
            Établissements
          </CardTitle>
          {clients.length === 0 ? (
            <EmptyState title="Aucun établissement client" />
          ) : (
            <ActionForm
              action={setGroupEstablishmentsAction}
              hidden={{ groupId: g.id }}
              submit="Enregistrer les établissements"
              pending="Enregistrement…"
            >
              <div className="grid gap-3 sm:grid-cols-2" data-groupe-etablissements>
                {clients.map((c) => (
                  <fieldset key={c.id} className="rounded-xl border border-border p-3">
                    <legend className="px-1 text-xs font-semibold text-muted">{c.name}</legend>
                    <div className="space-y-1.5">
                      {c.establishments.map((e) => (
                        <label key={e.id} className="flex min-h-9 items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            name="establishmentIds"
                            value={e.id}
                            defaultChecked={inGroup.has(e.id)}
                            className={check}
                          />
                          <span>{e.name}</span>
                          {elsewhere.has(e.id) && (
                            <Badge tone="neutral" title="Aussi dans ces groupes">
                              {elsewhere.get(e.id)!.join(", ")}
                            </Badge>
                          )}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                <GroupRequestField id="grp-demande" required={false} />
                <AdminCodeField id="grp-code" />
              </div>
            </ActionForm>
          )}
        </Card>
        <div className="space-y-6">
          <Card data-groupe-mercuriales>
            <CardTitle hint="Les fournisseurs envoient leur mercuriale à cette adresse : les prix de tous les établissements du groupe se mettent à jour.">
              Mercuriales par e-mail
            </CardTitle>
            {inbox ? (
              <div className="space-y-3">
                <PriceListInboxAddress address={inbox.address} />
                <p className="text-xs text-muted">
                  Photo, PDF ou Excel en pièce jointe. Le fournisseur est reconnu par son adresse e-mail (fiche
                  fournisseur) ou son nom dans le fichier. Les lignes douteuses restent à vérifier dans chaque compte.
                </p>
                {received.length > 0 && (
                  <ul className="divide-y divide-border text-sm" data-groupe-mercuriales-recues>
                    {received.slice(0, 8).map((m) => (
                      <li key={m.id} className="py-2">
                        <p className="font-medium">{m.fromAddress ?? "Expéditeur inconnu"}</p>
                        <p className="text-xs text-muted">
                          {dateTimeFr(m.receivedAt)} · {m.fileName ?? "sans pièce jointe"} ·{" "}
                          {m.status === "traite"
                            ? m.results
                                .map(
                                  (r) =>
                                    `${r.org} : ${
                                      r.status === "fournisseur_inconnu"
                                        ? "fournisseur inconnu"
                                        : r.status === "erreur"
                                          ? "non appliquée"
                                          : `${pluriel(r.applied, "prix", "prix")}${r.status === "a_verifier" ? ", à vérifier" : ""}`
                                    }`,
                                )
                                .join(" · ") || "aucun compte"
                            : m.status === "sans_piece"
                              ? "aucune mercuriale jointe"
                              : "illisible"}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
                <ActionForm
                  action={disableGroupPriceListInboxAction}
                  hidden={{ groupId: g.id }}
                  submit="Désactiver l'adresse"
                  pending="…"
                  buttonClass={iconButton}
                  confirm="Désactiver cette adresse ? Les mercuriales qui y arrivent ne seront plus lues. Les prix déjà mis à jour restent."
                />
              </div>
            ) : (
              <ActionForm
                action={createGroupPriceListInboxAction}
                hidden={{ groupId: g.id }}
                submit="Créer l'adresse du groupe"
                pending="Création…"
              >
                <p className="text-sm text-muted">
                  Une adresse Gmail propre à ce groupe, à donner aux fournisseurs qui changent leurs prix chaque semaine
                  (poisson, viande, fruits et légumes).
                </p>
              </ActionForm>
            )}
          </Card>
          <Card>
            <CardTitle hint="Un seul identifiant pour tous les établissements du groupe, en Administrateur.">
              Gérants
            </CardTitle>
            {g.managers.length === 0 ? (
              <p className="text-sm text-muted">Aucun gérant pour l&apos;instant.</p>
            ) : (
              <ul className="divide-y divide-border" data-groupe-gerants>
                {g.managers.map((m) => (
                  <li key={m.userId} className="flex items-start justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="font-medium">{m.displayName}</p>
                      <p className="truncate text-xs text-muted">{m.email}</p>
                      <p className="text-xs text-muted">Dernière connexion : {dateTimeFr(m.lastLoginAt)}</p>
                      {m.ownAccess.length > 0 && (
                        <p className="mt-1 text-xs text-muted">
                          Accès propre chez {m.ownAccess.map((o) => orgName.get(o) ?? "un client").join(", ")} :
                          inchangé par le groupe.
                        </p>
                      )}
                    </div>
                    <ActionForm
                      action={removeGroupManagerAction}
                      hidden={{ groupId: g.id, userId: m.userId }}
                      submit="Retirer"
                      pending="…"
                      buttonClass={iconButton}
                      confirm={`Retirer ${m.displayName} du groupe ? Ses accès venus de ce groupe sont fermés.`}
                    />
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <CardTitle>Ajouter un gérant</CardTitle>
            {g.establishments.length === 0 ? (
              <p className="text-sm text-muted">Cochez d&apos;abord au moins un établissement.</p>
            ) : (
              <ActionForm
                action={addGroupManagerAction}
                hidden={{ groupId: g.id }}
                submit="Ajouter"
                pending="Ajout…"
                reset
              >
                <div>
                  <Label htmlFor="gm-name" required>
                    Nom
                  </Label>
                  <Input id="gm-name" name="name" required minLength={2} maxLength={120} />
                </div>
                <div>
                  <Label htmlFor="gm-email" required>
                    E-mail
                  </Label>
                  <Input id="gm-email" name="email" type="email" required maxLength={200} />
                </div>
                <GroupRequestField id="gm-demande" />
                <AdminCodeField id="gm-code" />
                <p className="text-xs text-muted">
                  Le propriétaire de chaque compte client touché reçoit un e-mail : qui a reçu l&apos;accès, à quels
                  établissements, à la demande de qui.
                </p>
              </ActionForm>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
