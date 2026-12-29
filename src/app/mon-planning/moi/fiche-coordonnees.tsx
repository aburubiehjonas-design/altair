/** Mon espace, onglet Moi : coordonnées, lues d'abord, puis modifiées. */
import { shownContact } from "@/lib/team/contact-shown";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/primitives";
import { updateMyContactAction } from "../espace-actions";
import { formatPhone } from "@/lib/contact";
import { mySubmit } from "@/components/team/my-space/styles";
import { Row, card, type Profil } from "./fiche-commun";

export function MesCoordonnees({ e }: { e: Profil["employee"] }) {
  return (
    <section className={card}>
      <h3 className="mb-1 text-body font-bold text-fg">Coordonnées</h3>
      {/* v0.679 : les coordonnées se lisent d'abord ; le formulaire s'ouvre avec « Modifier ». */}
      <dl className="divide-y divide-border">
        <Row label="E-mail">{e.email}</Row>
        <Row label="Téléphone">{e.phone ? formatPhone(e.phone) : null}</Row>
        <Row label="Adresse">
          {e.addressLine || e.postalCode || e.city
            ? [e.addressLine, [e.postalCode, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")
            : null}
        </Row>
        <Row label="Contact d'urgence">
          {e.emergencyContact || e.emergencyPhone
            ? [e.emergencyContact, e.emergencyPhone ? formatPhone(e.emergencyPhone) : null].filter(Boolean).join(" · ")
            : null}
        </Row>
      </dl>
      <details className="mt-3" data-contact-edit>
        <summary className="-my-3 cursor-pointer py-3 text-sm font-semibold text-accent">
          Modifier mes coordonnées
        </summary>
        <ActionForm
          action={updateMyContactAction}
          hidden={{
            avant: shownContact({
              ...e,
              phone: formatPhone(e.phone),
              emergencyPhone: formatPhone(e.emergencyPhone),
            }),
          }}
          submit="Enregistrer"
          className="mt-3 space-y-3"
          buttonClass={mySubmit}
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <Label htmlFor="me-phone">Téléphone</Label>
              <Input id="me-phone" name="phone" type="tel" defaultValue={formatPhone(e.phone)} autoComplete="tel" />
            </div>
            <div className="col-span-2">
              <Label htmlFor="me-address">Adresse</Label>
              <Input
                id="me-address"
                name="addressLine"
                defaultValue={e.addressLine ?? ""}
                autoComplete="street-address"
              />
            </div>
            <div>
              <Label htmlFor="me-pc">Code postal</Label>
              <Input
                id="me-pc"
                name="postalCode"
                defaultValue={e.postalCode ?? ""}
                autoComplete="postal-code"
                autoCapitalize="characters"
              />
            </div>
            <div>
              <Label htmlFor="me-city">Ville</Label>
              <Input id="me-city" name="city" defaultValue={e.city ?? ""} autoComplete="address-level2" />
            </div>
            <div>
              <Label htmlFor="me-ec">Contact d&apos;urgence</Label>
              {/* Sans remplissage automatique : le téléphone proposait le nom et le numéro du salarié lui-même. */}
              <Input id="me-ec" name="emergencyContact" autoComplete="off" defaultValue={e.emergencyContact ?? ""} />
            </div>
            <div>
              <Label htmlFor="me-ep">Son téléphone</Label>
              <Input
                id="me-ep"
                name="emergencyPhone"
                type="tel"
                autoComplete="off"
                defaultValue={formatPhone(e.emergencyPhone)}
              />
            </div>
          </div>
        </ActionForm>
      </details>
    </section>
  );
}
