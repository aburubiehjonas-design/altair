import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { ORGANIZATION_KIND_LABEL, isPlatformAdmin, listPlatformMailboxes, listPlatformOrganizations, platformMailState, type OrganizationKind } from "@/lib/services/platform";
import { getPlatformSettings } from "@/lib/services/platform-settings";
import { overall, systemChecks, type CheckStatus } from "@/lib/services/supervision";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, Label, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { reactivateOrganizationAction, setPlatformMailAction, setSignupOpenAction, suspendOrganizationAction } from "./actions";

export const metadata: Metadata = { title: "Plateforme" };
export const dynamic = "force-dynamic";

const CHECK_TONE: Record<CheckStatus, "success" | "warning" | "danger" | "neutral"> = { ok: "success", attention: "warning", panne: "danger", inconnu: "neutral" };
const CHECK_LABEL: Record<CheckStatus, string> = { ok: "OK", attention: "À surveiller", panne: "En panne", inconnu: "Non mesuré" };
const KIND_TONE: Record<OrganizationKind, "demo" | "info" | "success"> = { demo: "demo", test: "info", production: "success" };
const date = (d: Date | null) => d ? d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" }) : "Jamais";
const dateTime = (d: Date | null) => d ? d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }) : "Jamais";
const smallButton = "inline-flex h-8 items-center justify-center rounded-lg border border-border px-3 text-xs font-medium hover:border-accent disabled:opacity-50";

/**
 * Console de la plateforme : réservée aux administrateurs de la plateforme (vérifié en base à chaque affichage).
 * Elle ne montre que des informations de compte, jamais les données métier des organisations.
 */
export default async function PlatformPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const [orgs, settings, boxes, mail, checks] = await Promise.all([listPlatformOrganizations(s.user.id), getPlatformSettings(), listPlatformMailboxes(s.user.id), platformMailState(s.user.id), systemChecks(s.user.id)]);
  const health = overall(checks);
  const selectable = boxes.filter((b) => b.active);
  return (
    <>
      <PageHeader eyebrow="Administration du site" title="Plateforme ALTAIR"
        description="Les comptes de toutes les organisations, l'ouverture des inscriptions et les suspensions. Aucune donnée métier (ventes, équipe, clients) n'est visible ici." />
      <div className="grid gap-6">
        <Card data-supervision>
          <CardTitle hint="Contrôles internes à chaque affichage. La surveillance extérieure prévient par e-mail si le site ou les sauvegardes s'arrêtent." action={<Badge tone={CHECK_TONE[health]}>{CHECK_LABEL[health]}</Badge>}>Supervision du site</CardTitle>
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <caption className="sr-only">État des contrôles techniques d&apos;ALTAIR</caption>
              <thead><tr><th scope="col">Contrôle</th><th scope="col">État</th><th scope="col">Détail</th></tr></thead>
              <tbody>{checks.map((c) => <tr key={c.code}><td>{c.label}</td><td><Badge tone={CHECK_TONE[c.status]}>{CHECK_LABEL[c.status]}</Badge></td><td className="text-xs text-muted">{c.detail}</td></tr>)}</tbody>
            </table>
          </div>
        </Card>
        <Card>
          <CardTitle hint={settings.updatedAt ? `Dernière modification : ${dateTime(settings.updatedAt)}` : undefined}>Inscription des nouveaux restaurants</CardTitle>
          <p className="mb-3 text-sm">
            {settings.signupOpen ? <Badge tone="success">Ouverte</Badge> : <Badge tone="warning">Fermée</Badge>}{" "}
            <span className="text-muted">{settings.signupOpen ? "N'importe quel restaurant peut créer un compte depuis la page d'inscription." : "La page d'inscription indique que les inscriptions sont fermées."}</span>
          </p>
          {settings.signupOpen && !mail.usable && (
            <p className="mb-3 text-sm text-warning">Ouverte, mais aucune boîte d&apos;envoi n&apos;est utilisable : les visiteurs voient « temporairement indisponible ». Voir « Boîte d&apos;envoi de la plateforme » ci-dessous.</p>
          )}
          <ActionForm action={setSignupOpenAction} hidden={{ open: settings.signupOpen ? "0" : "1" }} submit={settings.signupOpen ? "Fermer les inscriptions" : "Ouvrir les inscriptions"}
            pending="Enregistrement…" confirm={settings.signupOpen ? "Fermer les inscriptions de nouveaux restaurants ?" : "Ouvrir les inscriptions à tous les restaurants ?"} />
        </Card>
        <Card>
          <CardTitle>Boîte d&apos;envoi de la plateforme</CardTitle>
          <p className="mb-3 text-sm text-muted">
            Elle envoie les e-mails de confirmation d&apos;inscription et les liens de nouveau mot de passe des restaurants inscrits en ligne qui n&apos;ont pas encore leur propre Gmail.
            Seule une organisation de test (votre société, qui exploite ALTAIR) peut être choisie.
          </p>
          <div className="mb-3">
            {mail.usable && mail.isTest ? (
              <Alert tone="success" title={`E-mails envoyés par ${mail.address ?? "la boîte de l'organisation"} (${mail.name ?? "organisation"})`}>
                L&apos;inscription en ligne peut envoyer ses e-mails. Les envois apparaissent (destinataire et objet seulement) dans Équipe › E-mails et signature de cette organisation.
              </Alert>
            ) : mail.usable ? (
              <Alert tone="warning" title={`La boîte choisie (${mail.name ?? "organisation"}) n'est pas celle d'une organisation de test`}>
                L&apos;inscription fonctionne, mais « mot de passe oublié » n&apos;utilisera pas cette boîte. {mail.source === "variable" ? "Elle vient de la variable ALTAIR_PLATFORM_MAIL_ORG : choisissez plutôt une organisation de test ci-dessous." : "Choisissez une organisation de test ci-dessous."}
              </Alert>
            ) : (
              <Alert tone="danger" title="Aucune boîte d'envoi utilisable : l'inscription en ligne affiche « temporairement indisponible »">
                {mail.organizationId
                  ? `La boîte Gmail de « ${mail.name ?? "l'organisation choisie"} » n'est pas connectée ou a échoué au dernier essai. `
                  : "Aucune organisation n'est choisie. "}
                Pour corriger : ouvrez votre organisation de test, allez dans Équipe › E-mails et signature, enregistrez l&apos;adresse Gmail et son mot de passe d&apos;application puis réussissez l&apos;e-mail de test ; revenez ensuite ici pour la choisir.
              </Alert>
            )}
          </div>
          {boxes.length === 0 ? (
            <p className="text-sm text-muted">Aucune organisation de test : la société « TEST » de l&apos;exploitant n&apos;existe pas encore.</p>
          ) : (
            <>
              <ul className="mb-3 divide-y divide-border text-sm">
                {boxes.map((b) => (
                  <li key={b.organizationId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span><span className="font-medium">{b.name}</span> · <span className="text-muted">{b.address || "Aucune adresse Gmail enregistrée"}</span></span>
                    <span className="flex items-center gap-2">
                      {mail.organizationId === b.organizationId && <Badge tone="info">Choisie</Badge>}
                      {b.active ? <Badge tone="success">Connectée</Badge> : <Badge tone="warning">Non connectée</Badge>}
                    </span>
                  </li>
                ))}
              </ul>
              <ActionForm action={setPlatformMailAction} submit="Enregistrer" pending="Enregistrement…"
                confirm="Changer la boîte qui envoie les e-mails de la plateforme ? Si aucune n'est choisie, l'inscription en ligne devient indisponible.">
                <Label htmlFor="pf-mail">Organisation qui envoie</Label>
                <Select id="pf-mail" name="organizationId" defaultValue={settings.mailOrganizationId && selectable.some((b) => b.organizationId === settings.mailOrganizationId) ? settings.mailOrganizationId : ""}>
                  <option value="">Aucune (inscription indisponible)</option>
                  {selectable.map((b) => <option key={b.organizationId} value={b.organizationId}>{b.name} · {b.address}</option>)}
                </Select>
                {selectable.length === 0 && <p className="mt-2 text-xs text-muted">Aucune boîte de test connectée : connectez-en une d&apos;abord.</p>}
              </ActionForm>
            </>
          )}
        </Card>
        <Card>
          <CardTitle hint={`${orgs.length} organisation(s)`}>Organisations</CardTitle>
          {orgs.length === 0 ? <EmptyState title="Aucune organisation" /> : (
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead><tr><th>Nom</th><th>Type</th><th>Créée le</th><th>Établissements</th><th>Membres actifs</th><th>Dernière connexion</th><th>Adresse d&apos;inscription</th><th>État</th><th><span className="sr-only">Action</span></th></tr></thead>
                <tbody>
                  {orgs.map((o) => (
                    <tr key={o.id}>
                      <td className="font-medium">{o.name}</td>
                      <td><Badge tone={KIND_TONE[o.kind]}>{ORGANIZATION_KIND_LABEL[o.kind]}</Badge></td>
                      <td>{date(o.createdAt)}</td>
                      <td className="num">{o.establishments}</td>
                      <td className="num">{o.activeMembers}</td>
                      <td>{dateTime(o.lastLoginAt)}</td>
                      <td>{o.emailVerified === null ? <span className="text-muted">Sans objet (créée sans inscription)</span> : o.emailVerified ? <Badge tone="success">Confirmée</Badge> : <Badge tone="warning">Non confirmée</Badge>}</td>
                      <td>{o.suspendedAt ? <Badge tone="danger" title={`Depuis le ${dateTime(o.suspendedAt)}`}>Suspendue</Badge> : <Badge tone="neutral">Active</Badge>}</td>
                      <td>
                        {o.suspendedAt ? (
                          <ActionForm action={reactivateOrganizationAction} hidden={{ organizationId: o.id }} submit="Réactiver" pending="…" buttonClass={smallButton}
                            confirm={`Réactiver « ${o.name} » ? Ses membres pourront de nouveau se connecter.`} />
                        ) : o.hasPlatformAdmin ? (
                          <span className="text-xs text-muted" title="Un administrateur de la plateforme en est membre">Non suspendable</span>
                        ) : (
                          <ActionForm action={suspendOrganizationAction} hidden={{ organizationId: o.id }} submit="Suspendre" pending="…" buttonClass={smallButton}
                            confirm={`Suspendre « ${o.name} » ? Ses membres ne pourront plus se connecter. Aucune donnée n'est supprimée.`} />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-xs text-muted">Démonstration : données fictives. Test : société interne pour les essais. Production : vrais restaurants. Chaque action est inscrite au journal d&apos;audit de l&apos;organisation concernée.</p>
        </Card>
      </div>
    </>
  );
}
