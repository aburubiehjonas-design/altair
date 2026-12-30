import { Input, Label } from "@/components/ui/primitives";
import { formatPhone } from "@/lib/reservations/rules";

type C = {
  firstName: string | null;
  lastName: string;
  phone: string | null;
  email: string | null;
  birthday: string | null;
  vip: boolean;
  tags?: string[];
  allergies: string | null;
  preferences: string | null;
  notes: string | null;
};
const area =
  "min-h-20 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm field-sizing-content";

/** Champs d'une fiche client (création et modification). */
export function CustomerFields({ c, knownTags = [] }: { c?: C; knownTags?: string[] }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div>
        <Label htmlFor="c-last" required>
          Nom
        </Label>
        <Input
          id="c-last"
          name="lastName"
          required
          maxLength={80}
          defaultValue={c?.lastName ?? ""}
          autoComplete="off"
        />
      </div>
      <div>
        <Label htmlFor="c-first">Prénom</Label>
        <Input id="c-first" name="firstName" maxLength={60} defaultValue={c?.firstName ?? ""} autoComplete="off" />
      </div>
      <div>
        <Label htmlFor="c-phone">Téléphone</Label>
        <Input
          id="c-phone"
          name="phone"
          type="tel"
          inputMode="tel"
          maxLength={30}
          defaultValue={formatPhone(c?.phone)}
          autoComplete="off"
        />
      </div>
      <div>
        <Label htmlFor="c-email">E-mail</Label>
        <Input
          id="c-email"
          name="email"
          type="email"
          maxLength={200}
          defaultValue={c?.email ?? ""}
          autoComplete="off"
        />
      </div>
      <div>
        <Label htmlFor="c-bday">Anniversaire</Label>
        <Input id="c-bday" name="birthday" type="date" defaultValue={c?.birthday ?? ""} />
      </div>
      <label className="flex items-center gap-2 self-end pb-2 text-sm">
        <input type="checkbox" name="vip" value="1" defaultChecked={c?.vip} className="h-5 w-5" />
        Client VIP
      </label>
      <div className="sm:col-span-2">
        <Label htmlFor="c-tags">Étiquettes</Label>
        <Input
          id="c-tags"
          name="tags"
          maxLength={400}
          defaultValue={(c?.tags ?? []).join(", ")}
          placeholder="Ex. amateur de vin, entreprise, famille"
          autoComplete="off"
          list="c-tags-known"
          data-customer-tags
        />
        {knownTags.length > 0 && (
          <datalist id="c-tags-known">
            {knownTags.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        )}
        <p className="mt-1 text-xs text-muted">
          Séparées par des virgules, 10 au plus. Elles servent à filtrer la liste et à cibler une campagne.
          {knownTags.length ? ` Déjà utilisées : ${knownTags.slice(0, 8).join(", ")}.` : ""}
        </p>
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="c-allergies">Allergies et régimes</Label>
        <textarea
          id="c-allergies"
          name="allergies"
          maxLength={500}
          defaultValue={c?.allergies ?? ""}
          placeholder="Ex. arachide, sans gluten"
          className={area}
        />
        {/* Audit ChatGPT JUR-09 : donnée de santé, accord explicite à chaque ajout ou changement. */}
        <label className="mt-2 flex items-start gap-2 text-xs text-muted">
          <input type="checkbox" name="allergyConsent" value="1" className="mt-0.5 h-4 w-4" />
          <span>
            Le client accepte que ses allergies soient notées sur sa fiche (donnée de santé : accord explicite, demandé
            à chaque ajout ou changement). Il peut demander à tout moment qu&apos;elles soient effacées.
          </span>
        </label>
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="c-pref">Préférences</Label>
        <textarea
          id="c-pref"
          name="preferences"
          maxLength={500}
          defaultValue={c?.preferences ?? ""}
          placeholder="Ex. table près de la fenêtre, eau gazeuse"
          className={area}
        />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="c-notes">Notes internes</Label>
        <textarea id="c-notes" name="notes" maxLength={1000} defaultValue={c?.notes ?? ""} className={area} />
      </div>
    </div>
  );
}
