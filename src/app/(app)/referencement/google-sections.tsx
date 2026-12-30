import { ActionForm } from "@/components/ui/action-form";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import {
  DAYS,
  DAY_LABELS,
  GOOGLE_DESCRIPTION_MAX,
  MAX_ADDITIONAL_PHONES,
  MAX_ADDRESS_LINES,
  OPEN_STATUSES,
  OPEN_STATUS_LABELS,
  SLOTS_PER_DAY,
  TITLE_MAX,
  fichePart,
  type AttributeDef,
  type AttributeValues,
  type FicheEdit,
} from "@/lib/google/fiche-edit";
import { saveGoogleAttributesAction, saveGoogleSectionAction } from "./actions";
import { CategoryPicker } from "./category-picker";

const area =
  "w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm field-sizing-content";
const box = "rounded-xl border border-border p-3";
const EXTRA_SPECIAL_ROWS = 3;

/** Avertissement + case obligatoire avant une partie qui peut relancer la vérification Google (contrôlé aussi côté serveur). */
function Reverify({ what }: { what: string }) {
  return (
    <div className="mt-2 space-y-2">
      <Alert
        tone="warning"
        title={`Changer ${what} peut déclencher une nouvelle vérification de votre fiche par Google`}
      >
        <p className="text-xs">
          Pendant ce contrôle, la modification peut rester en attente et, plus rarement, la fiche peut être masquée ou
          demander une nouvelle validation (courrier, appel ou vidéo). Ne changez que si c&apos;est vraiment nécessaire.
        </p>
      </Alert>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="confirm" value="1" required className="mt-1" />
        <span>J&apos;ai compris, enregistrer quand même.</span>
      </label>
    </div>
  );
}

/**
 * Fiche Google reliée (v0.629.1, puis v0.633.1 : « tout ce qu'il y a sur une fiche Google ») : une partie = un formulaire =
 * un bouton. Seule la partie enregistrée part chez Google.
 */
export function GoogleSections({
  fiche,
  establishmentId,
  attributes,
  facebook = null,
}: {
  fiche: FicheEdit;
  establishmentId: string;
  attributes: { defs: AttributeDef[]; values: AttributeValues } | { error: string } | null;
  /** Page Facebook reliée (v0.635, MKX-12) : proposer d'y mettre les mêmes horaires. */
  facebook?: { pageName: string | null } | null;
}) {
  const form = (section: string, label: string) => ({
    action: saveGoogleSectionAction,
    hidden: { establishmentId, section, seen: fichePart(fiche, section) ?? "" },
    submit: `Enregistrer ${label} sur Google`,
  });
  const a = fiche.addressParts;
  const special = [
    ...fiche.specialHours,
    ...Array.from({ length: EXTRA_SPECIAL_ROWS }, () => ({ date: "", closed: false, open: "", close: "" })),
  ];
  return (
    <div className="mb-4 space-y-3" data-google-sections>
      <p className="text-xs text-muted">
        Chaque partie s&apos;enregistre seule : seule la partie enregistrée est envoyée à votre fiche Google, les autres
        ne changent pas.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <section className={box} data-google-section="title">
          <ActionForm {...form("title", "le nom")}>
            <Label htmlFor="g-title">Nom de l&apos;établissement</Label>
            <Input id="g-title" name="title" maxLength={TITLE_MAX} required defaultValue={fiche.title ?? ""} />
            <p className="mt-1 text-xs text-muted">Le nom réel, sans mot-clé ajouté (règle de Google).</p>
            <Reverify what="le nom" />
          </ActionForm>
        </section>
        <section className={box} data-google-section="openInfo">
          <ActionForm {...form("openInfo", "le statut")}>
            <Label htmlFor="g-open">Statut</Label>
            <Select id="g-open" name="open_status" defaultValue={fiche.openStatus}>
              {OPEN_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {OPEN_STATUS_LABELS[st]}
                </option>
              ))}
            </Select>
            <Label htmlFor="g-open-date">Date d&apos;ouverture (facultatif, AAAA-MM-JJ ou AAAA-MM)</Label>
            <Input id="g-open-date" name="open_date" defaultValue={fiche.openingDate} placeholder="2021-06-15" />
            <Reverify what="le statut" />
          </ActionForm>
        </section>
      </div>
      <section className={box} data-google-section="address">
        <ActionForm {...form("address", "l'adresse")}>
          <p className="text-sm font-medium">Adresse sur Google</p>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {Array.from({ length: Math.max(2, a.lines.length) }, (_, n) => n)
              .filter((n) => n < MAX_ADDRESS_LINES)
              .map((n) => (
                <Input
                  key={n}
                  aria-label={`Adresse, ligne ${n + 1}`}
                  name={`addr_line_${n}`}
                  defaultValue={a.lines[n] ?? ""}
                  placeholder={n === 0 ? "Numéro et rue" : "Complément"}
                />
              ))}
            <Input aria-label="Code postal" name="addr_postal" defaultValue={a.postalCode} placeholder="Code postal" />
            <Input aria-label="Ville" name="addr_city" defaultValue={a.locality} placeholder="Ville" />
            <Input aria-label="Pays (2 lettres)" name="addr_region" defaultValue={a.regionCode} maxLength={2} />
          </div>
          <Reverify what="l'adresse" />
        </ActionForm>
      </section>
      <section className={box} data-google-section="categories">
        <ActionForm {...form("categories", "les catégories")}>
          <p className="text-sm font-medium">Catégories sur Google</p>
          <CategoryPicker
            establishmentId={establishmentId}
            primary={fiche.categoryRefs.primary}
            additional={fiche.categoryRefs.additional}
          />
          <Reverify what="les catégories" />
        </ActionForm>
      </section>
      <section className={box} data-google-section="description">
        <ActionForm {...form("description", "la description")}>
          <Label htmlFor="g-desc">Description sur Google</Label>
          <textarea
            id="g-desc"
            name="description"
            maxLength={GOOGLE_DESCRIPTION_MAX}
            defaultValue={fiche.description}
            className={`${area} min-h-32`}
          />
        </ActionForm>
      </section>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <section className={box} data-google-section="phone">
          <ActionForm {...form("phone", "les téléphones")}>
            <Label htmlFor="g-phone">Téléphone principal</Label>
            <Input id="g-phone" name="phone" type="tel" autoComplete="off" defaultValue={fiche.phone} />
            {Array.from({ length: MAX_ADDITIONAL_PHONES }, (_, n) => (
              <Input
                key={n}
                aria-label={`Autre téléphone ${n + 1}`}
                name={`phone_extra_${n}`}
                type="tel"
                className="mt-2"
                defaultValue={fiche.additionalPhones[n] ?? ""}
                placeholder="Autre numéro (facultatif)"
              />
            ))}
          </ActionForm>
        </section>
        <section className={box} data-google-section="website">
          <ActionForm {...form("website", "le site")}>
            <Label htmlFor="g-web">Site internet sur Google</Label>
            <Input id="g-web" name="website" type="url" defaultValue={fiche.website} placeholder="https://" />
          </ActionForm>
        </section>
      </div>
      <section className={box} data-google-section="hours" data-google-hours>
        <ActionForm {...form("hours", "les horaires")}>
          <p className="text-sm font-medium">Horaires sur Google</p>
          <p className="mb-2 text-xs text-muted">
            Deux plages par jour (midi et soir). Laissez vide un jour de fermeture. Une fermeture après minuit finit le
            lendemain.
          </p>
          <div className="space-y-2">
            {DAYS.map((d) => (
              <div key={d} className="grid grid-cols-[84px_minmax(0,1fr)] items-center gap-2 text-sm" data-day={d}>
                <span>{DAY_LABELS[d]}</span>
                <div className="flex flex-wrap gap-2">
                  {Array.from({ length: Math.max(SLOTS_PER_DAY, fiche.hours[d].length) }, (_, n) => (
                    <span key={n} className="inline-flex max-w-full flex-wrap items-center gap-1">
                      <Input
                        aria-label={`${DAY_LABELS[d]}, plage ${n + 1}, ouverture`}
                        name={`h_${d}_${n}_o`}
                        type="time"
                        defaultValue={fiche.hours[d][n]?.open ?? ""}
                        className="w-28 max-w-full"
                      />
                      <span aria-hidden>–</span>
                      <Input
                        aria-label={`${DAY_LABELS[d]}, plage ${n + 1}, fermeture`}
                        name={`h_${d}_${n}_c`}
                        type="time"
                        defaultValue={fiche.hours[d][n]?.close ?? ""}
                        className="w-28 max-w-full"
                      />
                    </span>
                  ))}
                  {fiche.hours[d].length === 0 && <span className="self-center text-xs text-muted">Fermé</span>}
                </div>
              </div>
            ))}
          </div>
          {!fiche.hasHours && (
            <p className="mt-2 text-xs text-warning">Aucun horaire sur votre fiche Google : ajoutez-les ici.</p>
          )}
          {facebook ? (
            <label className="mt-3 flex min-h-11 items-center gap-2 text-sm lg:min-h-0" data-facebook-hours>
              <input type="checkbox" name="facebookHours" value="1" defaultChecked className="size-4" />
              Mettre les mêmes horaires sur la page Facebook{facebook.pageName ? ` « ${facebook.pageName} »` : ""}
            </label>
          ) : (
            <p className="mt-2 text-xs text-muted">
              Page Facebook non reliée : ses horaires se modifient sur Facebook.
            </p>
          )}
        </ActionForm>
      </section>
      <section className={box} data-google-section="specialHours">
        <ActionForm
          {...form("specialHours", "les horaires exceptionnels")}
          hidden={{
            establishmentId,
            section: "specialHours",
            seen: fichePart(fiche, "specialHours") ?? "",
            sh_count: String(special.length),
            sh_known: String(fiche.specialHours.length),
          }}
        >
          <p className="text-sm font-medium">Horaires exceptionnels (jours fériés, vacances, événements)</p>
          <p className="mb-2 text-xs text-muted">
            Un jour par ligne : cochez «&nbsp;Fermé&nbsp;» ou donnez une plage. Videz la date pour retirer une ligne.
          </p>
          <div className="space-y-2">
            {special.map((d, n) => (
              <div key={n} className="flex flex-wrap items-center gap-2 text-sm" data-special-row>
                <Input
                  aria-label={`Jour exceptionnel ${n + 1}, date`}
                  name={`sh_${n}_date`}
                  type="date"
                  defaultValue={d.date}
                  className="w-40"
                />
                <label className="inline-flex items-center gap-1">
                  <input type="checkbox" name={`sh_${n}_closed`} value="1" defaultChecked={d.closed} /> Fermé
                </label>
                <Input
                  aria-label={`Jour exceptionnel ${n + 1}, ouverture`}
                  name={`sh_${n}_o`}
                  type="time"
                  defaultValue={d.open}
                  className="w-28 max-w-full"
                />
                <span aria-hidden>–</span>
                <Input
                  aria-label={`Jour exceptionnel ${n + 1}, fermeture`}
                  name={`sh_${n}_c`}
                  type="time"
                  defaultValue={d.close}
                  className="w-28 max-w-full"
                />
              </div>
            ))}
          </div>
        </ActionForm>
      </section>
      <section className={box} data-google-section="attributes">
        <p className="text-sm font-medium">Services et équipements (attributs Google)</p>
        {!attributes ? null : "error" in attributes ? (
          <p className="mt-1 text-xs text-warning">Attributs illisibles pour le moment : {attributes.error}</p>
        ) : attributes.defs.length === 0 ? (
          <p className="mt-1 text-xs text-muted">Google ne propose aucun attribut pour la catégorie de cette fiche.</p>
        ) : (
          <ActionForm
            action={saveGoogleAttributesAction}
            hidden={{ establishmentId }}
            submit="Enregistrer les attributs sur Google"
          >
            <p className="mb-2 text-xs text-muted">
              Liste proposée par Google pour votre catégorie. Seuls les attributs que vous changez sont envoyés.
            </p>
            <AttributeGroups defs={attributes.defs} values={attributes.values} />
          </ActionForm>
        )}
      </section>
      <section className={box} data-google-section="labels">
        <ActionForm {...form("labels", "les libellés")}>
          <Label htmlFor="g-labels">Libellés internes (visibles par vous seul, séparés par des virgules)</Label>
          <Input id="g-labels" name="labels" defaultValue={fiche.labels.join(", ")} />
        </ActionForm>
      </section>
    </div>
  );
}

function AttributeGroups({ defs, values }: { defs: AttributeDef[]; values: AttributeValues }) {
  const groups = new Map<string, AttributeDef[]>();
  for (const d of defs) groups.set(d.group, [...(groups.get(d.group) ?? []), d]);
  return (
    <div className="space-y-2">
      {[...groups].map(([group, list]) => (
        <details key={group} className="rounded-lg border border-border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">
            {group} ({list.filter((d) => values[d.name] != null).length}/{list.length} renseignés)
          </summary>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {list.map((d) => (
              <AttributeField key={d.name} def={d} value={values[d.name] ?? null} />
            ))}
          </div>
        </details>
      ))}
    </div>
  );
}

function AttributeField({ def: d, value }: { def: AttributeDef; value: AttributeValues[string] }) {
  const k = `attr:${d.name}`;
  const marker = (
    <>
      <input type="hidden" name={`attrp:${d.name}`} value="1" />
      <input type="hidden" name={`attro:${d.name}`} value={JSON.stringify(value)} />
    </>
  );
  // Choix gardé par Google mais absent de sa liste actuelle : montré, sinon l'enregistrement l'effacerait.
  const chosen =
    d.type === "URL" ? [] : Array.isArray(value) ? value : typeof value === "string" && value ? [value] : [];
  const options = [
    ...d.options,
    ...chosen.filter((v) => !d.options.some((o) => o.value === v)).map((v) => ({ value: v, label: v })),
  ];
  if (d.type === "BOOL")
    return (
      <label className="text-sm">
        {marker}
        <span className="block">{d.label}</span>
        <Select name={k} defaultValue={value === true ? "true" : value === false ? "false" : ""}>
          <option value="">Non renseigné</option>
          <option value="true">Oui</option>
          <option value="false">Non</option>
        </Select>
      </label>
    );
  if (d.type === "ENUM")
    return (
      <label className="text-sm">
        {marker}
        <span className="block">{d.label}</span>
        <Select name={k} defaultValue={typeof value === "string" ? value : ""}>
          <option value="">Non renseigné</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </label>
    );
  if (d.type === "URL")
    return (
      <label className="text-sm">
        {marker}
        <span className="block">{d.label}</span>
        {(Array.isArray(value) && value.length ? value : [""]).map((u, n) => (
          <Input
            key={n}
            name={k}
            type="url"
            aria-label={n ? `${d.label}, adresse ${n + 1}` : undefined}
            placeholder="https://"
            defaultValue={u}
            className={n ? "mt-2" : undefined}
          />
        ))}
      </label>
    );
  const set = Array.isArray(value) ? value : [];
  return (
    <fieldset className="text-sm">
      {marker}
      <legend>{d.label}</legend>
      {options.map((o) => (
        <label key={o.value} className="mr-3 inline-flex items-center gap-1">
          <input type="checkbox" name={k} value={o.value} defaultChecked={set.includes(o.value)} /> {o.label}
        </label>
      ))}
    </fieldset>
  );
}
