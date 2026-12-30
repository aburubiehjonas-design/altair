/** Morceaux de « Rythme et publication » (`page.tsx`) : rythme, sources, bouton et langue, publication automatique. */
import Link from "next/link";
import { LienIci } from "@/components/ui/lien-ici";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { deLieu } from "@/lib/format/lieu";
import { CTA_LABELS, CTA_TYPES, spreadWeekdays } from "@/lib/google-posts/rules";
import { AUTOPUBLISH_CONFIRMATION } from "@/lib/google/publishing";
import type { getGooglePostSettings } from "@/lib/services/marketing/google-posts-reglages";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { saveGooglePostSettingsAction, setGooglePostAutopublishAction } from "../../actualites-actions";

type Reglages = Awaited<ReturnType<typeof getGooglePostSettings>>;
type Etablissement = { id: string; name: string };

export const DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const primary =
  "inline-flex h-11 items-center rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white disabled:opacity-50 lg:h-10";
const check = "flex min-w-0 items-center gap-2 text-sm [&>input]:shrink-0";

/** Valeurs lues à l'ouverture : le serveur ne remplace que ce qui a changé à l'écran. */
const lus = (st: Reglages) => {
  const box = (on: boolean) => (on ? "on" : "");
  return champsLus({
    enabled: box(st.enabled),
    scheduleMode: st.scheduleMode,
    jours: [...st.weekdays].sort().join(","),
    perWeek: String(st.perWeek),
    postTime: st.postTime,
    leadHours: String(st.leadHours),
    srcHours: box(st.srcHours),
    srcBestSellers: box(st.srcBestSellers),
    srcSeasonal: box(st.srcSeasonal),
    srcReviews: box(st.srcReviews),
    srcPhotos: box(st.srcPhotos),
    reviewMinRating: String(st.reviewMinRating),
    defaultCtaType: st.defaultCtaType,
    defaultCtaUrl: st.defaultCtaUrl,
    language: st.language,
  });
};

function Rythme({ st, est }: { st: Reglages; est: Etablissement }) {
  return (
    <Card>
      <CardTitle hint="ALTAIR prépare chaque actualité vers 6 h du matin, au moins le nombre d'heures choisi avant sa sortie. Il y en a une par jour au plus, et elle attend votre accord, sauf si la publication automatique est activée plus bas. Changer le rythme annule les actualités prévues que vous n'avez pas encore validées et qui n'en font plus partie.">
        Rythme
      </CardTitle>
      <label className={check}>
        <input type="checkbox" name="enabled" defaultChecked={st.enabled} className="h-5 w-5" /> Préparer
        automatiquement les actualités {deLieu(est.name)}
      </label>
      {/* Seuls les réglages du choix coché sont montrés ; l'autre garde ses valeurs. */}
      <fieldset className="group/quand mt-3 min-w-0 space-y-2">
        <legend className="mb-1 text-sm font-medium">Quand publier</legend>
        <label className={check}>
          <input
            type="radio"
            name="scheduleMode"
            value="weekdays"
            data-choix="weekdays"
            defaultChecked={st.scheduleMode === "weekdays"}
            className="h-5 w-5"
          />{" "}
          Des jours précis
        </label>
        <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-2 pl-7 group-has-[[data-choix=weekdays]:not(:checked)]/quand:hidden">
          {DAYS.map((d, i) => (
            <label key={d} className={check}>
              <input
                type="checkbox"
                name="weekdays"
                value={i + 1}
                defaultChecked={st.weekdays.includes(i + 1)}
                className="h-5 w-5"
              />
              {d}
            </label>
          ))}
        </div>
        <label className={check}>
          <input
            type="radio"
            name="scheduleMode"
            value="per_week"
            defaultChecked={st.scheduleMode === "per_week"}
            className="h-5 w-5"
          />{" "}
          Un nombre par semaine (jours répartis par ALTAIR)
        </label>
        <div className="min-w-0 pl-7 group-has-[[data-choix=weekdays]:checked]/quand:hidden">
          <Select
            name="perWeek"
            defaultValue={String(st.perWeek)}
            aria-label="Nombre par semaine"
            className="w-full min-w-0 max-w-full truncate sm:w-auto"
          >
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <option key={n} value={n}>
                {n} par semaine (
                {spreadWeekdays(n)
                  .map((d) => DAYS[d - 1])
                  .join(", ")}
                )
              </option>
            ))}
          </Select>
        </div>
      </fieldset>
      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <div>
          <Label htmlFor="postTime">Heure de publication (Paris, de 8 h à 22 h)</Label>
          <Input id="postTime" name="postTime" type="time" min="08:00" max="21:59" defaultValue={st.postTime} />
        </div>
        <div>
          <Label htmlFor="leadHours">Préparer combien d&apos;heures avant</Label>
          <Input id="leadHours" name="leadHours" type="number" min={12} max={168} defaultValue={st.leadHours} />
        </div>
      </div>
    </Card>
  );
}

function Sources({ st, est }: { st: Reglages; est: Etablissement }) {
  return (
    <Card>
      <CardTitle hint="ALTAIR alterne les sources pour ne pas publier deux fois le même thème d'affilée. Une fermeture à venir passe en premier.">
        Sources
      </CardTitle>
      <div className="grid gap-2 lg:grid-cols-2">
        <label className={check}>
          <input type="checkbox" name="srcHours" defaultChecked={st.srcHours} className="h-5 w-5" /> Fermetures
          exceptionnelles (HACCP, réservations, fiche Google)
        </label>
        <label className={check}>
          <input type="checkbox" name="srcBestSellers" defaultChecked={st.srcBestSellers} className="h-5 w-5" /> Plats
          les plus vendus (4 dernières semaines)
        </label>
        <label className={check}>
          <input type="checkbox" name="srcSeasonal" defaultChecked={st.srcSeasonal} className="h-5 w-5" /> Moments de
          l&apos;année (fêtes, saisons)
        </label>
        <label className={check}>
          <input type="checkbox" name="srcReviews" defaultChecked={st.srcReviews} className="h-5 w-5" /> Beaux avis
          clients (extrait sans nom)
        </label>
        <label className={check}>
          <input type="checkbox" name="srcPhotos" defaultChecked={st.srcPhotos} className="h-5 w-5" /> Mes photos
          (jamais deux fois la même avant d&apos;avoir tout utilisé)
        </label>
      </div>
      <p className="mt-2 text-xs text-muted">
        Vos photos sont jointes aux actualités sans visuel. Une photo avec un vrai titre («&nbsp;Burger maison&nbsp;»)
        peut aussi devenir le sujet d&apos;une actualité.{" "}
        <Link href={`/reputation/photos?e=${est.id}`} className="underline">
          Gérer mes photos
        </Link>
      </p>
      <div className="mt-3 max-w-xs">
        <Label htmlFor="reviewMinRating">Avis à partir de</Label>
        <Select id="reviewMinRating" name="reviewMinRating" defaultValue={String(st.reviewMinRating)}>
          <option value="5">5 ★</option>
          <option value="4">4 ★</option>
        </Select>
      </div>
    </Card>
  );
}

export function BoutonEtLangue({ st }: { st: Reglages }) {
  return (
    <Card>
      <CardTitle>{st.state.aiReady ? "Bouton et langue" : "Bouton"}</CardTitle>
      <div className="group/bouton grid gap-3 lg:grid-cols-3">
        <div>
          <Label htmlFor="defaultCtaType">Bouton d&apos;action par défaut</Label>
          <Select id="defaultCtaType" name="defaultCtaType" defaultValue={st.defaultCtaType ?? ""}>
            {[
              <option key="" value="">
                Aucun
              </option>,
              ...CTA_TYPES.map((c) => (
                <option key={c} value={c} data-choix={c}>
                  {CTA_LABELS[c]}
                </option>
              )),
            ]}
          </Select>
        </div>
        <div className="group-has-[option[data-choix=CALL]:checked]/bouton:hidden">
          <Label htmlFor="defaultCtaUrl">Adresse du bouton (https://…)</Label>
          <Input
            id="defaultCtaUrl"
            name="defaultCtaUrl"
            type="url"
            defaultValue={st.defaultCtaUrl ?? ""}
            placeholder={st.bookingUrl ?? "https://"}
          />
          {st.bookingUrl && <p className="mt-1 text-xs text-muted">Lien de réservation ALTAIR : {st.bookingUrl}</p>}
        </div>
        {/* Sans écriture par IA, tout est préparé en français : le choix ne changeait rien (C07-258). La valeur enregistrée est gardée. */}
        {st.state.aiReady ? (
          <div>
            <Label htmlFor="language">Langue</Label>
            <Select id="language" name="language" defaultValue={st.language}>
              <option value="fr">Français</option>
              <option value="en">Anglais</option>
            </Select>
          </div>
        ) : (
          <input type="hidden" name="language" value={st.language} />
        )}
      </div>
    </Card>
  );
}

export function FormulaireRythme({ st, est }: { st: Reglages; est: Etablissement }) {
  return (
    <ActionForm
      action={saveGooglePostSettingsAction}
      hidden={{
        establishmentId: est.id,
        [CHAMPS_LUS]: lus(st),
      }}
      submit="Enregistrer le rythme et les sources"
      buttonClass={primary}
    >
      <Rythme st={st} est={est} />
      <Sources st={st} est={est} />
      <BoutonEtLangue st={st} />
    </ActionForm>
  );
}

export function PublicationAuto({ st, est, manage }: { st: Reglages; est: Etablissement; manage: boolean }) {
  // En pause : plus rien ne part seul, et l'écran propose de reprendre.
  const running = st.autopublish && !st.pausedReason;
  const canAuto = st.readiness.ready || (st.state.googleConnected && !!st.state.location && !st.state.isDemo);
  return (
    <div className="mt-6" data-gpost-autopublish>
      <Card>
        <CardTitle hint="Désactivée par défaut. Une actualité avec un mot interdit n'est jamais publiée.">
          Publication automatique sur Google
        </CardTitle>
        <div className="mb-3 flex items-center gap-2">
          {running ? (
            <Badge tone="warning">Activée</Badge>
          ) : st.pausedReason ? (
            <Badge tone="danger">En pause</Badge>
          ) : (
            <Badge>Désactivée</Badge>
          )}
        </div>
        {st.pausedReason && (
          <div className="mb-3">
            <Alert tone="warning" title={st.pausedReason} />
          </div>
        )}
        {st.state.isDemo ? (
          <Alert tone="demo" title="Organisation de démonstration : aucune publication sur Google." />
        ) : !manage ? (
          <p className="text-sm">
            {running
              ? "Les actualités préparées partent sans validation."
              : "Chaque actualité préparée attend la validation d'une personne."}
          </p>
        ) : running ? (
          <ActionForm
            action={setGooglePostAutopublishAction}
            hidden={{ establishmentId: est.id, on: "0" }}
            submit="Désactiver la publication automatique"
            buttonClass={primary}
          >
            <p className="text-sm">
              Les actualités préparées par ALTAIR partent à leur heure sans validation, sauf si elles parlent
              d&apos;alcool. Désactiver : celles déjà planifiées sans validation repassent «&nbsp;à valider&nbsp;».
            </p>
          </ActionForm>
        ) : !canAuto ? (
          <p className="text-sm" data-autopublish-unavailable>
            Disponible une fois le compte Google relié et la fiche choisie.{" "}
            <LienIci href="/administration/connexions" className="text-accent underline">
              Réglages › Connexions
            </LienIci>
          </p>
        ) : (
          <ActionForm
            action={setGooglePostAutopublishAction}
            hidden={{ establishmentId: est.id, on: "1" }}
            submit={st.pausedReason ? "Reprendre la publication automatique" : "Activer la publication automatique"}
            buttonClass={primary}
          >
            <p className="text-sm">
              Sans validation, chaque actualité préparée partira à son créneau (entre 8 h et 22 h), sauf si elle parle
              d&apos;alcool.
            </p>
            <div>
              <Label htmlFor="confirmation">Pour activer, tapez {AUTOPUBLISH_CONFIRMATION}</Label>
              <Input id="confirmation" name="confirmation" autoComplete="off" placeholder={AUTOPUBLISH_CONFIRMATION} />
            </div>
          </ActionForm>
        )}
        {manage && st.pausedReason && !st.state.isDemo && (
          <ActionForm
            action={setGooglePostAutopublishAction}
            hidden={{ establishmentId: est.id, on: "0" }}
            submit="Ne pas reprendre"
            className="mt-3"
            buttonClass="inline-flex h-11 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold hover:bg-surface-2 disabled:opacity-50 lg:h-10"
          />
        )}
      </Card>
    </div>
  );
}
