import Link from "next/link";
import { ActionForm } from "@/components/ui/action-form";
import { OpenedSince } from "@/components/ui/opened-since";
import { DaysField } from "@/components/social/days-field";
import { NotLinked, oneEstablishment } from "@/components/social/network-views";
import { Alert, Badge, Card, Input, Label, PageHeader } from "@/components/ui/primitives";
import { saveSocialAutoAction } from "@/app/(app)/reseaux-sociaux/actions";
import type { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { spreadWeekdays } from "@/lib/google-posts/rules";
import { getMetaStatus } from "@/lib/services/marketing/social-connexion";
import { getSocialAuto } from "@/lib/services/marketing/social-auto";
import { SOCIAL_NETWORKS, type SocialNetwork } from "@/lib/social/rules";
import { dateFr } from "@/lib/format/premier-du-mois";

const box = "mt-0.5 h-5 w-5 shrink-0 accent-accent";
const when = dateFr({
  weekday: "long",
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Paris",
});

/** Même texte que Google : ce qu'ALTAIR sait vraiment du restaurant, jamais inventé. */
const SOURCES = [
  { key: "srcPhotos", label: "Mes photos", hint: "Avec leur titre. La même ne revient pas avant deux semaines." },
  { key: "srcClosures", label: "Fermetures exceptionnelles", hint: "Annoncées en premier, dès qu'elles sont notées." },
  { key: "srcBestSellers", label: "Plats les plus vendus", hint: "Des 4 dernières semaines." },
  { key: "srcSeasonal", label: "Moments de l'année", hint: "Fêtes et saisons. Déjà annoncé par vous : pas redit." },
  { key: "srcReviews", label: "Beaux avis clients", hint: "Extrait sans nom. Toujours à relire avant de partir." },
] as const;

function Choice({
  type,
  name,
  value,
  on,
  label,
  hint,
}: {
  type: "checkbox" | "radio";
  name: string;
  value?: string;
  on: boolean;
  label: string;
  hint?: string;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2.5">
      <input type={type} name={name} value={value} defaultChecked={on} className={box} />
      <span className="text-sm">
        <span className="block font-semibold text-fg">{label}</span>
        {hint && <span className="mt-0.5 block text-muted">{hint}</span>}
      </span>
    </label>
  );
}

/** « Automatique » (v0.2510) : la même page sur Instagram et sur Facebook, un seul réglage pour les deux réseaux. */
export async function NetworkAuto({
  s,
  network,
  sp,
}: {
  s: Awaited<ReturnType<typeof requirePage>>;
  network: SocialNetwork;
  sp: Record<string, string | string[] | undefined>;
}) {
  const { est, filter } = await oneEstablishment(s, sp, `/${network}/automatique`);
  const [a, meta] = await Promise.all([getSocialAuto(s.ctx, est.id), getMetaStatus(s.ctx, est.id)]);
  const manage = hasPermission(s.ctx, "marketing.manage");
  const names = SOCIAL_NETWORKS.filter((n) => a.networks.includes(n.code))
    .map((n) => n.label)
    .join(" et ");
  return (
    <>
      <PageHeader
        title="Automatique"
        description="ALTAIR écrit et publie à votre place, comme pour Google. Chaque publication part avec une de vos photos."
        actions={filter}
      />
      <NotLinked network={network} state={meta.state} />
      {a.paused && (
        <div className="mb-4">
          <Alert tone="warning" title="Arrêt d'urgence des automatisations actif : rien ne part tant qu'il dure.">
            L&apos;assistance ALTAIR peut le lever.
          </Alert>
        </div>
      )}
      {!a.hasPhoto && (
        <div className="mb-4">
          <Alert tone="warning" title="Aucune photo à publier pour ce restaurant : rien ne peut se préparer.">
            <Link href={`/${network}/photos?e=${est.id}`} className="underline">
              Ajouter des photos
            </Link>
          </Alert>
        </div>
      )}
      {a.approvalForced && (
        <div className="mb-4" data-social-auto-forced>
          <Alert
            tone="warning"
            title="Plus rien ne part seul : la personne qui avait réglé ces publications n'a plus accès."
          >
            {manage
              ? "Chacune attend votre accord. Enregistrez de nouveau pour qu'elles repartent seules."
              : "Chacune attend un accord. Prévenez la direction."}
          </Alert>
        </div>
      )}
      <Card className="max-w-3xl" data-social-auto>
        <div className="mb-3 flex flex-wrap items-center gap-2" data-social-auto-state>
          <Badge tone={a.enabled ? "success" : "neutral"}>{a.enabled ? "Activé" : "Désactivé"}</Badge>
          {a.enabled && (
            <span className="text-sm">
              {a.requireApproval || a.approvalForced ? "À valider avant de partir" : "Part sans validation"}, sur{" "}
              {names}
              {a.next && a.hasPhoto && !a.paused && <> · prochaine : {when.format(a.next)}</>}
            </span>
          )}
        </div>
        {manage ? (
          <ActionForm
            key={est.id}
            action={saveSocialAutoAction}
            hidden={{ establishmentId: est.id }}
            submit="Enregistrer"
            className="space-y-5"
          >
            <OpenedSince />
            <Choice type="checkbox" name="enabled" on={a.enabled} label={`Publier automatiquement pour ${est.name}`} />
            <fieldset>
              <legend className="font-semibold">Sur quels réseaux</legend>
              <div className="flex flex-wrap gap-x-6">
                {SOCIAL_NETWORKS.map((n) => (
                  <Choice
                    key={n.code}
                    type="checkbox"
                    name="networks"
                    value={n.code}
                    on={a.networks.includes(n.code)}
                    label={n.label}
                  />
                ))}
              </div>
            </fieldset>
            <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
              <DaysField days={a.mode === "weekdays" ? a.weekdays : spreadWeekdays(a.perWeek)} />
              <div>
                <Label htmlFor="time">Heure (Paris)</Label>
                <Input id="time" name="time" type="time" required defaultValue={a.time} className="w-32" />
              </div>
            </div>
            <fieldset>
              <legend className="font-semibold">De quoi parler</legend>
              <p className="text-sm text-muted">ALTAIR change de sujet à chaque fois. Rien n&apos;est inventé.</p>
              <div className="sm:grid sm:grid-cols-2 sm:gap-x-6">
                {SOURCES.map((x) => (
                  <Choice key={x.key} type="checkbox" name={x.key} on={a[x.key]} label={x.label} hint={x.hint} />
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="font-semibold">Avant de partir</legend>
              <Choice
                type="radio"
                name="approval"
                value="non"
                on={!a.requireApproval}
                label="Partir sans validation"
                hint="Préparée deux jours avant : vous pouvez encore la corriger ou l'écarter dans Publications. Un vin, une bière ou un cocktail attend toujours votre accord."
              />
              <Choice
                type="radio"
                name="approval"
                value="oui"
                on={a.requireApproval}
                label="Attendre mon accord"
                hint="Une notification vous prévient. Sans votre accord, rien ne part."
              />
            </fieldset>
          </ActionForm>
        ) : (
          <p className="text-sm text-muted">Lecture seule.</p>
        )}
      </Card>
    </>
  );
}
