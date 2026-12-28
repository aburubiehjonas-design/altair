import { deNom } from "@/lib/format/lieu";
import Link from "next/link";
import { notFound } from "next/navigation";
import { KeyRound, LockOpen, Search } from "lucide-react";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { ACCOUNT_FILTERS, parseAccountFilter, searchAccounts } from "@/lib/services/platform/platform-accounts";
import { ActionForm } from "@/components/ui/action-form";
import { FilterChips } from "@/components/ui/filter-chips";
import { Pager } from "@/components/ui/pager";
import { Badge, Card, EmptyState, Input, Label, buttonClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { pageParam, param } from "@/lib/web/params";
import { AdminCodeField } from "../admin-code-field";
import { AdminDialog } from "../admin-dialog";
import { platformMetadata } from "../metadata";
import { dateTimeFr, iconButton, num } from "../tabs";
import {
  closeAccountSessionsAction,
  correctAccountEmailAction,
  resendConfirmationAction,
  sendAccountResetLinkAction,
  unlockAccountAction,
} from "./actions";

export const generateMetadata = platformMetadata("Administration ALTAIR · Comptes");
export const dynamic = "force-dynamic";

const LOCK_LABEL = {
  verrou: "Bloqué : trop d'essais",
  protection: "Bloqué : essais depuis plusieurs endroits",
  reseau: "Bloqué : trop d'essais sur son Wi-Fi",
} as const;

/**
 * Admin ALTAIR › Clients › Comptes (audit 360° chantier 14) : retrouver la personne qui appelle parmi tous les restaurants,
 * débloquer sa connexion ou lui envoyer un lien de nouveau mot de passe, sans ouvrir son compte.
 */
export default async function PlatformAccountsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const sp = await searchParams;
  const q = param(sp.q).trim().slice(0, 100);
  const filter = parseAccountFilter(param(sp.filtre));
  const r = await searchAccounts(s.user.id, { q, filter, page: pageParam(sp.page) });
  const href = (p: { filtre?: string; page?: number }) => {
    const u = new URLSearchParams();
    if (q) u.set("q", q);
    const f = p.filtre ?? filter;
    if (f !== "tous") u.set("filtre", f);
    if (p.page && p.page > 1) u.set("page", String(p.page));
    const str = u.toString();
    return `/plateforme/comptes${str ? `?${str}` : ""}`;
  };
  return (
    <>
      <form method="get" className="mb-3" role="search">
        <label htmlFor="cp-q" className="sr-only">
          Rechercher une personne
        </label>
        <div className="flex min-h-11 items-center gap-2 overflow-hidden rounded-btn border border-border bg-surface px-3 focus-within:border-accent">
          <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden />
          <input
            id="cp-q"
            name="q"
            type="search"
            defaultValue={q}
            maxLength={100}
            placeholder="Nom, e-mail, nom d'utilisateur ou restaurant"
            className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted"
          />
        </div>
        {filter !== "tous" && <input type="hidden" name="filtre" value={filter} />}
      </form>
      <FilterChips
        label="Filtrer les comptes"
        active={filter}
        items={ACCOUNT_FILTERS.map((f) => ({ ...f, count: r.counts[f.key], href: href({ filtre: f.key }) }))}
      />
      {r.items.length === 0 ? (
        <EmptyState title={filter === "bloques" && !q ? "Aucune connexion bloquée" : "Aucun compte ne correspond"}>
          {q || filter !== "tous" ? (
            <Link href="/plateforme/comptes" className="text-accent hover:underline">
              Voir tous les comptes
            </Link>
          ) : null}
        </EmptyState>
      ) : (
        <Card className="p-0!">
          <ul className="divide-y divide-border text-sm" data-comptes-plateforme>
            {r.items.map((a) => (
              <li
                key={a.id}
                className="flex items-start justify-between gap-3 px-4 py-3.5 lg:items-center"
                data-compte={a.id}
              >
                <div className="grid min-w-0 flex-1 gap-x-6 lg:grid-cols-2 lg:items-center">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-fg">{a.displayName}</span>
                      {a.lock && (
                        <Badge tone="danger" className="whitespace-normal!">
                          {LOCK_LABEL[a.lock]}
                        </Badge>
                      )}
                      {a.unconfirmed && <Badge tone="warning">Adresse non confirmée</Badge>}
                      {a.mailRefusedAt && <Badge tone="danger">E-mails refusés</Badge>}
                      {a.disabled && <Badge tone="neutral">Désactivé</Badge>}
                      {a.platformAdmin && <Badge tone="info">Admin ALTAIR</Badge>}
                    </p>
                    <p className="break-all text-xs text-muted">
                      {a.email}
                      {a.username ? ` · nom d'utilisateur : ${a.username}` : ""}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-x-3 text-xs text-muted">
                      {a.restaurants.map((x) => (
                        <span key={x.id} className="inline-flex flex-wrap items-center gap-x-1">
                          <Link
                            href={`/plateforme/${x.id}`}
                            className="inline-flex min-h-8 items-center font-medium text-accent hover:underline pointer-coarse:min-h-11"
                          >
                            {x.name}
                          </Link>
                          <span>· {ROLE_LABEL[x.role as Role] ?? x.role}</span>
                          {x.suspended && <Badge tone="warning">Suspendu</Badge>}
                        </span>
                      ))}
                    </p>
                    <p className="text-xs text-muted">
                      Dernière connexion : {a.lastLoginAt ? dateTimeFr(a.lastLoginAt) : "jamais"}
                      {a.sessions > 0 && ` · ${pluriel(a.sessions, "connexion ouverte", "connexions ouvertes")}`}
                    </p>
                  </div>
                </div>
                {a.disabled || a.platformAdmin ? (
                  // Même largeur que les boutons des autres lignes : les colonnes restent alignées.
                  <div className="hidden w-48 shrink-0 lg:block" aria-hidden />
                ) : (
                  <div className="flex shrink-0 flex-col items-end gap-2 lg:w-48">
                    {a.lock && (
                      <ActionForm
                        action={unlockAccountAction}
                        hidden={{ userId: a.id }}
                        pending="…"
                        buttonClass={`${iconButton} pointer-coarse:h-11`}
                        confirm={`Débloquer la connexion ${deNom(a.displayName)} ? Vérifiez que c'est bien cette personne qui vous appelle.`}
                        submit={
                          <>
                            <LockOpen className="h-3.5 w-3.5" aria-hidden />
                            Débloquer <span className="sr-only">: {a.displayName}</span>
                          </>
                        }
                      />
                    )}
                    <AdminDialog
                      id={`lien-${a.id}`}
                      title={`Accès ${deNom(a.displayName)}`}
                      triggerClass={`${iconButton} pointer-coarse:h-11`}
                      triggerLabel={`Dépanner l'accès : ${a.displayName}`}
                      trigger={
                        <>
                          <KeyRound className="h-3.5 w-3.5" aria-hidden />
                          {/* Une ligne entière par compte pour ce bouton : six écrans au téléphone pour 25 comptes. */}
                          <span className="max-sm:sr-only">Dépanner l&apos;accès</span>
                        </>
                      }
                    >
                      {a.mailRefusedAt && (
                        <p className="mb-4 rounded-btn border border-danger/25 bg-danger/8 p-3 text-fg" role="note">
                          Un e-mail envoyé à <span className="break-all font-medium">{a.email}</span> a été refusé (
                          {dateTimeFr(a.mailRefusedAt)}) : cette adresse n&apos;existe sans doute pas. Corrigez-la plus
                          bas avant d&apos;envoyer un lien, il n&apos;arriverait pas.
                        </p>
                      )}
                      {a.unconfirmed && (
                        <>
                          <h3 className="mb-1 font-semibold text-fg">Lien de confirmation jamais ouvert</h3>
                          <ActionForm
                            action={resendConfirmationAction}
                            uneFois
                            hidden={{ userId: a.id }}
                            submit="Renvoyer le lien de confirmation"
                            pending="Envoi…"
                          >
                            <p className="text-muted">
                              La personne ne peut pas se connecter avant d&apos;ouvrir le lien envoyé à{" "}
                              <span className="break-all font-medium text-fg">{a.email}</span>. Sans confirmation,
                              l&apos;inscription est effacée au bout de 7 jours. Adresse mal tapée ? Corrigez-la plus
                              bas : le lien repart tout seul.
                            </p>
                          </ActionForm>
                        </>
                      )}
                      {!a.unconfirmed && (
                        <>
                          <h3 className="mb-1 font-semibold text-fg">Mot de passe oublié</h3>
                          <ActionForm
                            action={sendAccountResetLinkAction}
                            uneFois
                            hidden={{ userId: a.id }}
                            submit="Envoyer le lien"
                            pending="Envoi…"
                          >
                            <p className="text-muted">
                              Un e-mail part à <span className="break-all font-medium text-fg">{a.email}</span> avec un
                              lien valable 1 heure. Vous ne voyez pas ce lien, et le mot de passe actuel marche tant que
                              la personne n&apos;en choisit pas un autre.
                            </p>
                          </ActionForm>
                          <h3 className="mb-1 mt-5 border-t border-border pt-4 font-semibold text-fg">
                            Téléphone perdu ou volé
                          </h3>
                          <ActionForm
                            action={closeAccountSessionsAction}
                            hidden={{ userId: a.id }}
                            submit="Déconnecter tous ses appareils"
                            pending="Déconnexion…"
                            buttonClass={`${buttonClass("secondary", "md")} pointer-coarse:min-h-11`}
                          >
                            <p className="text-muted">
                              {a.sessions > 0
                                ? `${pluriel(a.sessions, "connexion ouverte", "connexions ouvertes")} en ce moment. Tout se ferme, et les notifications s'arrêtent sur ses appareils.`
                                : "Aucune connexion ouverte en ce moment. Les notifications s'arrêtent sur ses appareils."}{" "}
                              Son mot de passe ne change pas : si quelqu&apos;un d&apos;autre le connaît, envoyez aussi
                              le lien ci-dessus.
                            </p>
                          </ActionForm>
                        </>
                      )}
                      <h3 className="mb-1 mt-5 border-t border-border pt-4 font-semibold text-fg">
                        Adresse e-mail fausse ou perdue
                      </h3>
                      <ActionForm
                        action={correctAccountEmailAction}
                        uneFois
                        hidden={{ userId: a.id }}
                        submit="Corriger l'adresse"
                        buttonClass={`${buttonClass("secondary", "md")} pointer-coarse:min-h-11`}
                      >
                        <p className="text-muted">
                          La personne se connectera avec la nouvelle adresse.
                          {!a.unconfirmed && " L'ancienne reçoit un e-mail qui le dit."} Vérifiez d&apos;abord que
                          c&apos;est bien cette personne qui vous appelle.
                        </p>
                        <div>
                          <Label htmlFor={`mail-${a.id}`} required>
                            Nouvelle adresse
                          </Label>
                          <Input
                            id={`mail-${a.id}`}
                            name="email"
                            type="email"
                            autoComplete="off"
                            required
                            maxLength={200}
                          />
                        </div>
                        <div>
                          <Label htmlFor={`motif-${a.id}`} required>
                            Demandé par (qui, comment)
                          </Label>
                          <Input
                            id={`motif-${a.id}`}
                            name="motif"
                            required
                            minLength={5}
                            maxLength={200}
                            placeholder="Ex. : la personne, au téléphone"
                          />
                        </div>
                        <AdminCodeField id={`code-${a.id}`} />
                      </ActionForm>
                    </AdminDialog>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <p className="mt-3 text-center text-xs text-muted" data-comptes-count>
        {pluriel(num(r.total), "compte")}
      </p>
      <Pager page={r.page} pages={r.pages} href={(n) => href({ page: n })} label="Pages des comptes" className="mt-3" />
    </>
  );
}
