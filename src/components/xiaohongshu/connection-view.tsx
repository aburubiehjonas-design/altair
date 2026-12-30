/** Réglages › Connexions : un compte Xiaohongshu par établissement (v0.791). Seul le lien du profil est noté. */
import { hasPermission } from "@/lib/auth/permissions";
import { getXhsProfile } from "@/lib/services/marketing/xiaohongshu";
import { profileUrl } from "@/lib/xiaohongshu/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Input, Label, buttonClass } from "@/components/ui/primitives";
import { linkXhsAction, unlinkXhsAction } from "@/app/(app)/xiaohongshu/actions";
import type { Session } from "./shared";

export async function xhsStates(s: Session, establishments: { id: string; name: string }[]) {
  return Promise.all(establishments.map(async (e) => ({ est: e, profile: await getXhsProfile(s.ctx, e.id) })));
}

export function XhsConnectionView({ s, states }: { s: Session; states: Awaited<ReturnType<typeof xhsStates>> }) {
  const manage = hasPermission(s.ctx, "marketing.manage");
  return (
    <div className="space-y-5" data-xhs-accounts>
      <ul className="space-y-5">
        {states.map(({ est, profile }) => {
          const url = profile.accountKey ? profileUrl(profile.accountKey) : null;
          return (
            <li key={est.id} className="space-y-2" data-establishment={est.name}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">{est.name}</span>
                {profile.linked ? <Badge tone="success">Relié</Badge> : <Badge>À relier</Badge>}
              </div>
              {profile.linked ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-body font-semibold wrap-anywhere">{profile.accountName}</p>
                    {url ? (
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-11 items-center text-sm text-accent underline wrap-anywhere lg:min-h-0"
                      >
                        {profile.accountKey}
                      </a>
                    ) : (
                      <p className="text-sm text-muted">Numéro {profile.accountKey}</p>
                    )}
                  </div>
                  {manage && (
                    <ActionForm
                      action={unlinkXhsAction}
                      hidden={{ establishmentId: est.id }}
                      quoi={est.name}
                      submit="Délier"
                      confirm="Délier ce compte ? Vos publications préparées restent dans ALTAIR."
                      className="space-y-0"
                      buttonClass={buttonClass("secondary")}
                    />
                  )}
                </div>
              ) : manage ? (
                <ActionForm action={linkXhsAction} hidden={{ establishmentId: est.id }} quoi={est.name} submit="Relier">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor={`xhs-name-${est.id}`} required>
                        Nom du compte
                      </Label>
                      <Input id={`xhs-name-${est.id}`} name="name" maxLength={60} autoComplete="off" required />
                    </div>
                    <div>
                      <Label htmlFor={`xhs-profile-${est.id}`} required>
                        Lien du profil ou numéro Xiaohongshu
                      </Label>
                      <Input
                        id={`xhs-profile-${est.id}`}
                        name="profile"
                        maxLength={500}
                        autoComplete="off"
                        placeholder="https://www.xiaohongshu.com/user/profile/…"
                        required
                      />
                    </div>
                  </div>
                </ActionForm>
              ) : (
                <p className="text-xs text-muted">Seule la direction peut relier ce compte.</p>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-xs leading-relaxed text-muted">
        Dans l&apos;application Xiaohongshu : votre profil, Partager, Copier le lien. ALTAIR ne demande jamais votre mot
        de passe. Vous appuyez sur Publier et vous collez les réponses : Xiaohongshu ferme les comptes tenus par un
        robot.
      </p>
    </div>
  );
}
