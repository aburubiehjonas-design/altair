import { Input, Label } from "@/components/ui/primitives";
import { formatPhone } from "@/lib/reservations/rules";

type C = { firstName: string | null; lastName: string; phone: string | null; email: string | null; birthday: string | null; vip: boolean; allergies: string | null; preferences: string | null; notes: string | null };
const area = "min-h-20 w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-base lg:text-sm";

/** Champs d'une fiche client (création et modification). */
export function CustomerFields({ c }: { c?: C }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div><Label htmlFor="c-last" required>Nom</Label><Input id="c-last" name="lastName" required maxLength={80} defaultValue={c?.lastName ?? ""} autoComplete="off" /></div>
      <div><Label htmlFor="c-first">Prénom</Label><Input id="c-first" name="firstName" maxLength={60} defaultValue={c?.firstName ?? ""} autoComplete="off" /></div>
      <div><Label htmlFor="c-phone">Téléphone</Label><Input id="c-phone" name="phone" type="tel" inputMode="tel" maxLength={30} defaultValue={formatPhone(c?.phone)} autoComplete="off" /></div>
      <div><Label htmlFor="c-email">E-mail</Label><Input id="c-email" name="email" type="email" maxLength={200} defaultValue={c?.email ?? ""} autoComplete="off" /></div>
      <div><Label htmlFor="c-bday">Anniversaire</Label><Input id="c-bday" name="birthday" type="date" defaultValue={c?.birthday ?? ""} /></div>
      <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="vip" value="1" defaultChecked={c?.vip} className="h-5 w-5" />Client VIP</label>
      <div className="sm:col-span-2"><Label htmlFor="c-allergies">Allergies et régimes</Label><textarea id="c-allergies" name="allergies" maxLength={500} defaultValue={c?.allergies ?? ""} placeholder="Ex. arachide, sans gluten" className={area} /></div>
      <div className="sm:col-span-2"><Label htmlFor="c-pref">Préférences</Label><textarea id="c-pref" name="preferences" maxLength={500} defaultValue={c?.preferences ?? ""} placeholder="Ex. table près de la fenêtre, eau gazeuse" className={area} /></div>
      <div className="sm:col-span-2"><Label htmlFor="c-notes">Notes internes</Label><textarea id="c-notes" name="notes" maxLength={1000} defaultValue={c?.notes ?? ""} className={area} /></div>
    </div>
  );
}
