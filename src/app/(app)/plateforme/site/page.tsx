import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { isPlatformAdmin, listPlatformMailboxes, platformMailState } from "@/lib/services/platform/platform";
import { getPlatformSettings } from "@/lib/services/platform/platform-settings";
import { overall, systemChecks, type CheckStatus } from "@/lib/services/platform/supervision";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Label, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { setPlatformMailAction, setSignupOpenAction } from "../actions";
import { PlatformTabs, dateTimeFr as dateTime } from "../tabs";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Site");
export const dynamic = "force-dynamic";

const CHECK_TONE: Record<CheckStatus, "success" | "warning" | "danger" | "neutral"> = {
  ok: "success",
  attention: "warning",
  panne: "danger",
  inconnu: "neutral",
};
const CHECK_LABEL: Record<CheckStatus, string> = {
  ok: "OK",
  attention: "À surveiller",
  panne: "En panne",
  inconnu: "Non mesuré",
};

/** Réglages du site : supervision, inscriptions, boîte d'envoi (administrateur ALTAIR seulement, relu en base). */
export default async function PlatformSitePage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const [settings, boxes, mail, checks] = await Promise.all([
    getPlatformSettings(),
    listPlatformMailboxes(s.user.id),
    platformMailState(s.user.id),
    systemChecks(s.user.id),
  ]);
  const health = overall(checks);
  const selectable = boxes.filter((b) => b.active);
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="site" />
      <div className="grid gap-6">
        <Card data-supervision>
          <CardTitle action={<Badge tone={CHECK_TONE[health]}>{CHECK_LABEL[health]}</Badge>}>Supervision</CardTitle>
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <caption className="sr-only">État des contrôles techniques d&apos;ALTAIR</caption>
              <thead>
                <tr>
                  <th scope="col">Contrôle</th>
                  <th scope="col">État</th>
                  <th scope="col">Détail</th>
                </tr>
              </thead>
              <tbody>
                {checks.map((c) => (
                  <tr key={c.code}>
                    <td>{c.label}</td>
                    <td>
                      <Badge tone={CHECK_TONE[c.status]}>{CHECK_LABEL[c.status]}</Badge>
                    </td>
                    <td className="text-xs text-muted">{c.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card>
          <CardTitle hint={settings.updatedAt ? `Dernière modification : ${dateTime(settings.updatedAt)}` : undefined}>
            Inscriptions
          </CardTitle>
          <p className="mb-3 text-sm">
            {settings.signupOpen ? <Badge tone="success">Ouvertes</Badge> : <Badge tone="warning">Fermées</Badge>}
          </p>
          {settings.signupOpen && !mail.usable && (
            <p className="mb-3 text-sm text-warning">
              Aucune boîte d&apos;envoi utilisable : inscription indisponible.
            </p>
          )}
          <ActionForm
            action={setSignupOpenAction}
            hidden={{ open: settings.signupOpen ? "0" : "1" }}
            submit={settings.signupOpen ? "Fermer les inscriptions" : "Ouvrir les inscriptions"}
            pending="Enregistrement…"
            confirm={
              settings.signupOpen
                ? "Fermer les inscriptions de nouveaux restaurants ?"
                : "Ouvrir les inscriptions à tous les restaurants ?"
            }
          />
        </Card>
        <Card>
          <CardTitle hint="E-mails envoyés par ALTAIR (mot de passe oublié…).">Boîte d&apos;envoi</CardTitle>
          <div className="mb-3">
            {mail.usable && mail.isTest ? (
              <Alert tone="success" title={`${mail.address ?? "Boîte"} · ${mail.name ?? ""}`} />
            ) : mail.usable ? (
              <Alert tone="warning" title={`${mail.name ?? "Boîte choisie"} : pas une organisation de test`} />
            ) : (
              <Alert tone="danger" title="Aucune boîte utilisable">
                Connectez le Gmail de votre société de test (Équipe › E-mails et signature), puis choisissez-la ici.
              </Alert>
            )}
          </div>
          {boxes.length === 0 ? (
            <p className="text-sm text-muted">Aucune organisation de test.</p>
          ) : (
            <>
              <ul className="mb-3 divide-y divide-border text-sm">
                {boxes.map((b) => (
                  <li key={b.organizationId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      <span className="font-medium">{b.name}</span> ·{" "}
                      <span className="text-muted">{b.address || "Aucune adresse Gmail enregistrée"}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      {mail.organizationId === b.organizationId && <Badge tone="info">Choisie</Badge>}
                      {b.active ? <Badge tone="success">Connectée</Badge> : <Badge tone="warning">Non connectée</Badge>}
                    </span>
                  </li>
                ))}
              </ul>
              <ActionForm
                action={setPlatformMailAction}
                submit="Enregistrer"
                pending="Enregistrement…"
                confirm="Changer la boîte d'envoi ?"
              >
                <Label htmlFor="pf-mail">Boîte</Label>
                <Select
                  id="pf-mail"
                  name="organizationId"
                  defaultValue={
                    settings.mailOrganizationId &&
                    selectable.some((b) => b.organizationId === settings.mailOrganizationId)
                      ? settings.mailOrganizationId
                      : ""
                  }
                >
                  <option value="">Aucune</option>
                  {selectable.map((b) => (
                    <option key={b.organizationId} value={b.organizationId}>
                      {b.name} · {b.address}
                    </option>
                  ))}
                </Select>
              </ActionForm>
            </>
          )}
        </Card>
      </div>
    </>
  );
}
