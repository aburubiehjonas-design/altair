import type { Metadata } from "next";
import QRCode from "qrcode";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import { encryptionAvailable } from "@/lib/auth/secret-box";
import { getSecurityStatus, pendingTotp } from "@/lib/services/account";
import { Alert, Badge, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { InstallCard } from "@/components/shell/install-hint";
import { DisableMfa, EnrollMfa, LoginForm, PasswordForm, RegenerateCodes } from "./forms";
import { mfaAvailableFor, hasPermission } from "@/lib/auth/permissions";
import { myPinStatus } from "@/lib/services/clock";
import { ActionForm } from "@/components/ui/action-form";
import { ownPinAction } from "../pointeuse/actions";

export const metadata: Metadata = { title: "Mon profil" };

const fmt = (d: Date | null) => (d ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris" }).format(d) : "Jamais");

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ secours?: string; "2fa"?: string }> }) {
  const s = await requirePage();
  const sp = await searchParams;
  const secours = sp.secours;
  const forced = sp["2fa"] === "obligatoire";
  const st = await getSecurityStatus(s.user.id);
  const canEncrypt = encryptionAvailable();
  // Compte administrateur de la plateforme : code obligatoire à chaque connexion (ADR-2FA-ADMIN), même si ALTAIR_MFA est coupé.
  const adminMfa = s.user.platformAdmin;
  const mfaOn = mfaAvailableFor(adminMfa);
  const pending = st.totpPending && canEncrypt ? await pendingTotp(s.user.id) : null;
  const pins = hasPermission(s.ctx, "self.view") || hasPermission(s.ctx, "haccp.record") ? await myPinStatus(s.ctx) : [];
  // QR code vers Mon profil, pour ouvrir ALTAIR sur le téléphone depuis un ordinateur (adresse publique du site seulement).
  const appUrl = process.env.APP_URL?.replace(/\/$/, "") || (process.env.ALTAIR_DOMAIN && /^[a-z0-9.-]+$/i.test(process.env.ALTAIR_DOMAIN) ? `https://${process.env.ALTAIR_DOMAIN}` : null);
  const installQr = appUrl ? await QRCode.toString(`${appUrl}/profil`, { type: "svg", margin: 1 }) : null;
  const pendingQr = pending ? { secret: pending.secret, qrSvg: await QRCode.toString(pending.uri, { type: "svg", margin: 1 }) } : null;

  return (
    <>
      <PageHeader eyebrow="Compte" title="Mon profil" description={mfaOn ? "Identité, mot de passe, double authentification et sessions ouvertes." : "Identité et mot de passe."} />
      {mfaOn && forced && !st.totpEnabledAt && <div className="mb-6" data-mfa-required><Alert tone="warning" title="Double authentification obligatoire">{adminMfa ? <>Le compte administrateur ALTAIR est protégé par un code à 6 chiffres à chaque connexion. Activez-la</> : <>Votre organisation l&apos;impose aux comptes de direction. Activez-la</>} ci-dessous (2 minutes avec une application comme Google Authenticator ou Authy) pour accéder au reste d&apos;ALTAIR.</Alert></div>}
      {mfaOn && secours && <div className="mb-6"><Alert tone="warning" title="Vous vous êtes connecté avec un code de secours">Il est maintenant inutilisable. Il vous reste {st.recoveryCodesRemaining} code(s). Si votre téléphone est perdu, désactivez puis réactivez la double authentification avec le nouveau.</Alert></div>}
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Card className="xl:col-span-2" data-install-card>
          <CardTitle hint="Gratuit, sans App Store">ALTAIR sur mon téléphone</CardTitle>
          <InstallCard qrSvg={installQr} />
        </Card>
        <Card>
          <CardTitle>Identité</CardTitle>
          <dl className="grid grid-cols-[140px_1fr] gap-y-2 text-sm">
            <dt className="text-muted">Nom</dt><dd>{st.displayName}</dd>
            <dt className="text-muted">E-mail</dt><dd className="break-all">{st.email}</dd>
            <dt className="text-muted">Nom d&apos;utilisateur</dt><dd>{st.username ?? "aucun (connexion par e-mail)"}</dd>
            <dt className="text-muted">Rôle</dt><dd>{ROLE_LABEL[s.ctx.role]} · {s.org.name}</dd>
            {s.user.platformAdmin && <><dt className="text-muted">ALTAIR</dt><dd>Administrateur : tous les clients, tous les accès</dd></>}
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

        <Card data-login-card>
          <CardTitle>E-mail et nom d&apos;utilisateur</CardTitle>
          <LoginForm email={st.email} username={st.username} />
        </Card>

        <Card>
          <CardTitle>Changer le mot de passe</CardTitle>
          <PasswordForm />
        </Card>

        {mfaOn && (
        <Card data-mfa-card>
          <CardTitle hint={st.totpEnabledAt ? undefined : adminMfa ? "Obligatoire pour le compte administrateur" : "Recommandé avant de saisir de vraies données"} action={st.totpEnabledAt ? <Badge tone="success">Active</Badge> : <Badge tone="warning">Inactive</Badge>}>Double authentification</CardTitle>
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
                <p className="mb-2 text-[13px] font-medium text-fg">{adminMfa ? "Changer de téléphone" : "Désactiver la double authentification"}</p>
                {adminMfa && <p className="mb-2 text-xs text-muted">Le code reste obligatoire : après la désactivation, ALTAIR vous demande aussitôt de scanner un nouveau QR code avec le nouveau téléphone.</p>}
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

      </div>
    </>
  );
}
