import { Money } from "@/lib/finance";
import { EVENT_KINDS } from "@/lib/quotes/rules";
import { LEAD_SOURCES } from "@/lib/commercial/rules";
import { Input, Label, Select } from "@/components/ui/primitives";
import { formatPhone } from "@/lib/contact";

export const STAGE_TONE: Record<string, "success" | "warning" | "danger" | "neutral" | "info"> = {
  nouveau: "warning",
  contacte: "info",
  devis: "info",
  negociation: "info",
  gagne: "success",
  perdu: "neutral",
};
export const area = "min-h-20 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm";

export type LeadValues = {
  establishmentId: string;
  title: string;
  eventKind: string | null;
  eventDate: string | null;
  guests: number | null;
  budgetTtc: string | null;
  contactName: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  source: string | null;
  nextActionOn: string | null;
  nextAction: string | null;
  notes: string | null;
  customerId: string | null;
};

/** Champs d'une demande, partagés entre la création et la modification. */
export function LeadFields({
  v,
  establishments,
  narrow,
}: {
  v: LeadValues;
  establishments: { id: string; name: string }[];
  narrow?: boolean;
}) {
  return (
    <div className={narrow ? "grid gap-4" : "grid gap-4 sm:grid-cols-2"}>
      {establishments.length > 1 ? (
        <div className="sm:col-span-2">
          <Label htmlFor="l-est" required>
            Établissement
          </Label>
          <Select id="l-est" name="establishmentId" defaultValue={v.establishmentId}>
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
      ) : (
        <input type="hidden" name="establishmentId" value={v.establishmentId} />
      )}
      <input type="hidden" name="customerId" value={v.customerId ?? ""} />
      <div className="sm:col-span-2">
        <Label htmlFor="l-title" required>
          Objet de la demande
        </Label>
        <Input
          id="l-title"
          name="title"
          required
          defaultValue={v.title}
          placeholder="Ex. Dîner de fin d'année, 40 personnes"
        />
      </div>
      <div>
        <Label htmlFor="l-kind">Type d&apos;événement</Label>
        <Select id="l-kind" name="eventKind" defaultValue={v.eventKind ?? ""}>
          <option value="">Non précisé</option>
          {EVENT_KINDS.map((k) => (
            <option key={k.code} value={k.code}>
              {k.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="l-date">Date souhaitée</Label>
        <Input id="l-date" name="eventDate" type="date" defaultValue={v.eventDate ?? ""} />
      </div>
      <div>
        <Label htmlFor="l-guests">Nombre de personnes</Label>
        <Input id="l-guests" name="guests" inputMode="numeric" defaultValue={v.guests ?? ""} />
      </div>
      <div>
        <Label htmlFor="l-budget">Budget annoncé (TTC, €)</Label>
        <Input
          id="l-budget"
          name="budgetTtc"
          inputMode="decimal"
          defaultValue={v.budgetTtc ? Money.of(v.budgetTtc).toFixed().replace(".", ",") : ""}
          placeholder="Ex. 2 500"
        />
      </div>
      <div>
        <Label htmlFor="l-contact" required>
          Contact
        </Label>
        <Input id="l-contact" name="contactName" required defaultValue={v.contactName} autoComplete="off" />
      </div>
      <div>
        <Label htmlFor="l-company">Société</Label>
        <Input id="l-company" name="company" defaultValue={v.company ?? ""} />
      </div>
      <div>
        <Label htmlFor="l-email">E-mail</Label>
        <Input id="l-email" name="email" type="email" defaultValue={v.email ?? ""} />
      </div>
      <div>
        <Label htmlFor="l-phone">Téléphone</Label>
        <Input id="l-phone" name="phone" type="tel" defaultValue={formatPhone(v.phone)} />
      </div>
      <div>
        <Label htmlFor="l-source">Origine</Label>
        <Select id="l-source" name="source" defaultValue={v.source ?? ""}>
          <option value="">Non renseignée</option>
          {LEAD_SOURCES.map((k) => (
            <option key={k.code} value={k.code}>
              {k.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="l-next">Prochaine relance</Label>
        <Input id="l-next" name="nextActionOn" type="date" defaultValue={v.nextActionOn ?? ""} />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="l-next-what">À faire à cette date</Label>
        <Input
          id="l-next-what"
          name="nextAction"
          defaultValue={v.nextAction ?? ""}
          placeholder="Ex. Rappeler pour confirmer le menu"
        />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="l-notes">Notes</Label>
        <textarea id="l-notes" name="notes" className={area} defaultValue={v.notes ?? ""} />
      </div>
    </div>
  );
}
