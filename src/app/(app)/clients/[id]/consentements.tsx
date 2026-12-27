/** Fiche client : accords pour les messages. */
import { KeptSelect } from "@/components/ui/kept-select";
import { channelProof } from "@/lib/reservations/consent-proof";
import { CONSENT_SOURCES, consentSourceLabel } from "@/lib/services/reservations/customers";
import { PhoneFold } from "@/components/ui/phone-fold";
import { ActionForm } from "@/components/ui/action-form";
import { OpenedSince } from "@/components/ui/opened-since";
import { Card, Label } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";
import { consentAction } from "../actions";
import { btn, type Client } from "./commun";

/** Accords donnés, leurs preuves, et leur modification. */
export function Consentements({ c, canManage }: { c: Client; canManage: boolean }) {
  return (
    <Card>
      <h2 className="mb-1 text-lead font-semibold text-fg">Consentements marketing</h2>
      <p className="mb-3 text-xs text-muted">
        Sans accord, le client ne reçoit que les messages liés à ses réservations (confirmation, modification,
        annulation).
      </p>
      <p className="mb-3 text-sm">
        E-mail : <b>{c.consentEmail ? "accepté" : "non"}</b> · SMS : <b>{c.consentSms ? "accepté" : "non"}</b> ·
        WhatsApp : <b>{c.consentWhatsapp ? "accepté" : "non"}</b> · Mesure des ouvertures :{" "}
        <b data-consent-tracking>{c.consentEmailTracking ? "acceptée" : "non"}</b>
        {(["email", "sms", "whatsapp"] as const).map((ch) => {
          const pr = channelProof(c, ch);
          return pr.at ? (
            <span key={ch} className="block text-xs text-muted" data-consent-proof={ch}>
              {ch === "email" ? "E-mail" : ch === "sms" ? "SMS" : "WhatsApp"} : changé le {fmtDateTime(pr.at)}
              {pr.source ? ` · ${pr.source === "retrait" ? "retrait de l'accord" : consentSourceLabel(pr.source)}` : ""}
            </span>
          ) : null;
        })}
      </p>
      {canManage && (
        <PhoneFold label="Modifier les consentements">
          <ActionForm
            // Après une fusion, les cases reprennent les accords enregistrés : une case périmée les retirerait au prochain enregistrement.
            key={[c.consentEmail, c.consentEmailTracking, c.consentSms, c.consentWhatsapp, c.consentSource].join()}
            action={consentAction}
            hidden={{ id: c.id }}
            submit="Enregistrer les consentements"
            buttonClass={`${btn} w-full border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
          >
            <OpenedSince />
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="consentEmail"
                value="1"
                defaultChecked={c.consentEmail}
                className="h-5 w-5"
              />
              Accepte les e-mails (offres, événements)
            </label>
            <label className="flex items-center gap-2 pl-7 text-sm">
              <input
                type="checkbox"
                name="consentEmailTracking"
                value="1"
                defaultChecked={c.consentEmailTracking}
                className="h-5 w-5"
              />
              Accepte qu&apos;on mesure l&apos;ouverture et les clics
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="consentSms" value="1" defaultChecked={c.consentSms} className="h-5 w-5" />
              Accepte les SMS
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="consentWhatsapp"
                value="1"
                defaultChecked={c.consentWhatsapp}
                className="h-5 w-5"
              />
              Accepte WhatsApp
            </label>
            <div>
              <Label htmlFor="c-src">Comment l&apos;accord a été donné</Label>
              <KeptSelect
                id="c-src"
                name="source"
                defaultValue={
                  c.consentSource && CONSENT_SOURCES.some((x) => x.code === c.consentSource) ? c.consentSource : ""
                }
                className="h-11 w-full rounded-btn border border-border px-3 text-sm text-fg lg:h-10"
              >
                <option value="">—</option>
                {CONSENT_SOURCES.map((x) => (
                  <option key={x.code} value={x.code}>
                    {x.label}
                  </option>
                ))}
              </KeptSelect>
            </div>
          </ActionForm>
        </PhoneFold>
      )}
    </Card>
  );
}
