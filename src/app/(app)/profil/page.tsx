import type { Metadata } from "next";
import QRCode from "qrcode";
import { readDeviceToken, requirePage } from "@/lib/auth/session";
import { listKnownDevices } from "@/lib/services/login-devices";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import { encryptionAvailable } from "@/lib/auth/secret-box";
import { getSecurityStatus, pendingTotp } from "@/lib/services/account";
import { Alert, Badge, Button, Card, CardTitle, PageHeader, tableClass } from "@/components/ui/primitives";
import { InstallSteps } from "@/components/shell/install-hint";
import { DisableMfa, EnrollMfa, PasswordForm, RegenerateCodes } from "./forms";
import { forgetDeviceAction, revokeSessionsAction } from "./actions";
import { mfaAvailable, hasPermission } from "@/lib/auth/permissions";
import { myPinStatus } from "@/lib/services/clock";
import { ActionForm } from "@/components/ui/action-form";
import { ownPinAction } from "../pointeuse/actions";

export const metadata: Metadata = { title: "Mon profil" };

const fmt = (d: Date | null) => (d ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris" }).format(d) : "Jamais");

function device(ua: string | null) {
  if (!ua) return "Appareil inconnu";
  const os = /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "Autre";
  const br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Navigateur";
  return `${br} · ${os}`;
}

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ secours?: string; "2fa"?: string }> }) {
  const s = await requirePage();
  const sp = await searchParams;
  const secours = sp.secours;
  const forced = sp["2fa"] === "obligatoire";
  const st = await getSecurityStatus(s.user.id);
  const canEncrypt = encryptionAvailable();
  const pending = st.totpPending && canEncrypt ? await pendingTotp(s.user.id) : null;
  const pins = hasPermission(s.ctx, "self.view") || hasPermission(s.ctx, "haccp.record") ? await myPinStatus(s.ctx) : [];
  const devices = await listKnownDevices(s.user.id, await readDeviceToken());
  const pendingQr = pending ? { secret: pending.secret, qrSvg: await QRCode.toString(pending.uri, { type: "svg", margin: 1 }) } : null;

  return (
    <>
      <PageHeader eyebrow="Compte" title="Mon profil" description={mfaAvailable() ? "Identité, mot de passe, double authentification et sessions ouvertes." : "Identité, mot de passe, appareils et sessions ouvertes."} />
      {mfaAvailable() && forced && !st.totpEnabledAt && <div className="mb-6" data-mfa-required><Alert tone="warning" title="Double authentification obligatoire">Votre organisation l&apos;impose aux comptes de direction. Activez-la ci-dessous (2 minutes avec une application comme Google Authenticator ou Authy) pour accéder au reste d&apos;ALTAIR.</Alert></div>}
      {mfaAvailable() && secours && <div className="mb-6"><Alert tone="warning" title="Vous vous êtes connecté avec un code de secours">Il est maintenant inutilisable. Il vous reste {st.recoveryCodesRemaining} code(s). Si votre téléphone est perdu, désactivez puis réactivez la double authentification avec le nouveau.</Alert></div>}
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Card>
          <CardTitle>Identité</CardTitle>
          <dl className="grid grid-cols-[140px_1fr] gap-y-2 text-sm">
            <dt className="text-muted">Nom</dt><dd>{st.displayName}</dd>
            <dt className="text-muted">E-mail</dt><dd className="break-all">{st.email}</dd>
            <dt className="text-muted">Rôle</dt><dd>{ROLE_LABEL[s.ctx.role]} · {s.org.name}</dd>
            <dt className="text-muted">Dernière connexion</dt><dd>{fmt(st.lastLoginAt)}</dd>
            <dt className="text-muted">Mot de passe</dt><dd>{st.passwordChangedAt ? `modifié le ${fmt(st.passwordChangedAt)}` : "jamais modifié depuis la création du compte"}</dd>
          </dl>
        </Card>

        {pins.length > 0 && (
          <Card data-own-pin>
            <CardTitle hint="Pointage et tablette HACCP">Mon code à 4 chiffres</CardTitle>
            <ul className="space-y-3 text-sm">{pins.map((p) => (
              <li key={p.employeeId}>
                <p>{pins.length > 1 ? <strong>{p.establishment} : </strong> : null}{p.hasPin ? "Votre code est actif." : "Vous n'avez pas encore de code."}</p>
                {p.canChoose ? (
                  <ActionForm action={ownPinAction} hidden={{ employeeId: p.employeeId }} submit={p.hasPin ? "Changer mon code" : "Choisir mon code"} reset className="mt-2 flex flex-wrap items-center gap-2 space-y-0">
                    <input name="pin" data-secret type="password" inputMode="numeric" pattern="\d{4,6}" required minLength={4} maxLength={6} autoComplete="off" placeholder="4 à 6 chiffres" aria-label="Mon nouveau code"
                      className="h-9 w-44 rounded-[10px] border border-border px-3 font-mono text-sm tracking-widest text-fg placeholder:text-muted" />
                  </ActionForm>
                ) : <p className="mt-1 text-xs text-muted">Votre responsable fixe les codes : demandez-lui pour le créer ou le changer.</p>}
              </li>
            ))}</ul>
          </Card>
        )}

        <Card>
          <CardTitle>Changer le mot de passe</CardTitle>
          <PasswordForm />
        </Card>

        {mfaAvailable() && (
        <Card>
          <CardTitle hint={st.totpEnabledAt ? undefined : "Recommandé avant de saisir de vraies données"} action={st.totpEnabledAt ? <Badge tone="success">Active</Badge> : <Badge tone="warning">Inactive</Badge>}>Double authentification</CardTitle>
          {!canEncrypt ? (
            <Alert tone="danger" title="Indisponible sur ce serveur">La clé de chiffrement ALTAIR_ENCRYPTION_KEY n&apos;est pas configurée. Elle est créée automatiquement au prochain déploiement.</Alert>
          ) : st.totpEnabledAt ? (
            <div className="space-y-5">
              <p className="text-sm text-muted">Activée le {fmt(st.totpEnabledAt)}. Chaque connexion demande un code de votre application d&apos;authentification.</p>
              <div>
                <p className="mb-2 text-[13px] font-medium text-fg">Codes de secours : <span className="num">{st.recoveryCodesRemaining}</span> restant(s) sur 10</p>
                <RegenerateCodes />
              </div>
              <div className="border-t border-border pt-4">
                <p className="mb-2 text-[13px] font-medium text-fg">Désactiver la double authentification</p>
                <DisableMfa />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted">En plus du mot de passe, un code à 6 chiffres généré par votre téléphone sera demandé à chaque connexion. Un mot de passe volé ne suffira plus.</p>
              <EnrollMfa pending={pendingQr} />
            </div>
          )}
        </Card>
        )}

        <Card>
          <CardTitle hint={`${st.sessions.length} session(s) active(s)`}>Sessions ouvertes</CardTitle>
          <div className="max-h-[26rem] overflow-auto rounded-lg focus-visible:outline-2 focus-visible:outline-accent" tabIndex={0} role="region" aria-label="Sessions ouvertes">
            <table className={tableClass}>
              <thead><tr><th>Appareil</th><th>Adresse IP</th><th>Ouverte le</th></tr></thead>
              <tbody>
                {st.sessions.map((x) => (
                  <tr key={x.id}><td>{device(x.userAgent)}{x.id === s.sessionId && <Badge tone="accent" className="ml-2">Cette session</Badge>}</td><td className="num">{x.ip ?? "—"}</td><td className="whitespace-nowrap">{fmt(x.createdAt)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {st.sessions.length > 1 && (
            <form action={revokeSessionsAction} className="mt-4"><Button type="submit" size="sm" variant="secondary">Fermer les autres sessions</Button></form>
          )}
        </Card>
        <Card>
          <div id="appareils" className="scroll-mt-24" />
          <CardTitle hint="Un e-mail et une notification vous préviennent à chaque connexion depuis un appareil jamais utilisé">Appareils connus</CardTitle>
          {devices.length === 0 ? (
            <p className="text-sm text-muted">Aucun appareil enregistré pour l&apos;instant : celui-ci le sera à votre prochaine connexion (sans alerte pour le tout premier).</p>
          ) : (
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <caption className="sr-only">Appareils depuis lesquels votre compte s&apos;est connecté</caption>
                <thead><tr><th scope="col">Appareil</th><th scope="col">Dernière adresse IP</th><th scope="col">Première connexion</th><th scope="col">Dernière connexion</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
                <tbody>
                  {devices.map((d) => (
                    <tr key={d.id}>
                      <td>{d.label}{d.current && <Badge tone="accent" className="ml-2">Cet appareil</Badge>}</td>
                      <td className="num">{d.lastIp ?? "—"}</td><td>{fmt(d.firstSeenAt)}</td><td>{fmt(d.lastSeenAt)}</td>
                      <td>
                        <form action={forgetDeviceAction}>
                          <input type="hidden" name="deviceId" value={d.id} />
                          <Button type="submit" size="sm" variant="ghost" aria-label={`Oublier l'appareil ${d.label}`}>Oublier</Button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-xs text-muted">Un appareil oublié redéclenche l&apos;alerte à sa prochaine connexion. Vous ne reconnaissez pas un appareil ? Changez votre mot de passe, puis fermez les autres sessions.</p>
        </Card>
        <Card>
          <CardTitle hint="Gratuit, sans App Store">ALTAIR sur votre téléphone</CardTitle>
          <InstallSteps />
        </Card>
      </div>
    </>
  );
}
