/**
 * Prélèvement SEPA fait par l'éditeur avec sa banque : identifiants, et fichier de remise (norme ISO 20022, pain.008).
 *
 * Schéma « Core », en euros. Version 001.08 par défaut (référence interbancaire depuis le 17/03/2024) ; 001.02 au choix, que
 * la plupart des banques acceptent encore (CFONB, note « Migration ISO 20022 » du 17/12/2025). La banque dit laquelle elle attend.
 */
import { normalizeIban } from "@/lib/team/hr";

/** Pays où l'IBAN suffit, sans adresse ni BIC (Espace économique européen), et Monaco. */
const IBAN_ONLY = "AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IS IT LI LT LU LV MT NL NO PL PT RO SE SI SK MC".split(
  " ",
);

export type IbanCheck = { iban: string } | { error: string };
/** IBAN relu et vérifié (clé de contrôle, longueur française, pays accepté). */
export function checkIban(raw: string): IbanCheck {
  const typed = raw.replace(/[\s.-]/g, "").toUpperCase();
  if (!typed) return { error: "Écrivez l'IBAN du restaurant." };
  if (/^(FR|MC)/.test(typed) && typed.length < 27)
    return { error: `Il manque des caractères : un IBAN français en a 27, vous en avez écrit ${typed.length}.` };
  if (/^(FR|MC)/.test(typed) && typed.length > 27)
    return { error: `Il y a des caractères en trop : un IBAN français en a 27, vous en avez écrit ${typed.length}.` };
  const iban = normalizeIban(raw);
  if (!iban) return { error: "Cet IBAN n'est pas bon : recopiez-le depuis votre RIB." };
  if (!IBAN_ONLY.includes(iban.slice(0, 2)))
    return {
      error: "Ce compte est dans un pays que nous ne pouvons pas prélever. Utilisez un compte français ou européen.",
    };
  return { iban };
}

/** Identifiant créancier SEPA français : FR, clé, code activité, numéro national. Rend null s'il est faux. */
export function normalizeCreditorId(raw: string): string | null {
  const s = raw.replace(/[\s.-]/g, "").toUpperCase();
  const m = /^FR(\d{2})([A-Z0-9]{3})([A-Z0-9]{6})$/.exec(s);
  if (!m) return null;
  // Clé calculée sans le code activité (EPC262-08).
  const digits = `${m[3]}FR${m[1]}`.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  return BigInt(digits) % 97n === 1n ? s : null;
}

/** Texte accepté par toutes les banques : lettres sans accent, chiffres et quelques signes. */
const plain = (s: string, max: number) =>
  s
    .replace(/œ/g, "oe")
    .replace(/Œ/g, "OE")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[’`]/g, "'")
    .replace(/&/g, "+")
    .replace(/[^A-Za-z0-9/\-?:().,'+ ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();

export type Debit = {
  number: string;
  amountCents: number;
  rum: string;
  signedOn: string;
  debtor: string;
  iban: string;
};
export type SepaFile = {
  reference: string;
  createdAt: Date;
  collectOn: string;
  creditor: { name: string; iban: string; id: string };
  version: "08" | "02";
  debits: Debit[];
};

const euros = (cents: number) => {
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new RangeError("Montant de prélèvement invalide");
  const s = String(cents).padStart(3, "0");
  return `${s.slice(0, -2)}.${s.slice(-2)}`;
};
const AGENT = "<FinInstnId><Othr><Id>NOTPROVIDED</Id></Othr></FinInstnId>";

/**
 * Fichier XML à déposer sur le site de la banque. Tous les prélèvements sont « récurrents » : depuis novembre 2016, le
 * Conseil européen des paiements n'exige plus de type à part pour le premier.
 */
export function sepaXml(f: SepaFile): string {
  if (!f.debits.length) throw new RangeError("Aucun prélèvement");
  const name = plain(f.creditor.name, 70);
  const total = euros(f.debits.reduce((n, x) => n + x.amountCents, 0));
  const debit = (d: Debit) => `
      <DrctDbtTxInf>
        <PmtId><EndToEndId>${plain(d.number, 35)}</EndToEndId></PmtId>
        <InstdAmt Ccy="EUR">${euros(d.amountCents)}</InstdAmt>
        <DrctDbtTx><MndtRltdInf><MndtId>${d.rum}</MndtId><DtOfSgntr>${d.signedOn}</DtOfSgntr></MndtRltdInf></DrctDbtTx>
        <DbtrAgt>${AGENT}</DbtrAgt>
        <Dbtr><Nm>${plain(d.debtor, 70) || "SOCIETE"}</Nm></Dbtr>
        <DbtrAcct><Id><IBAN>${d.iban}</IBAN></Id></DbtrAcct>
        <RmtInf><Ustrd>${plain(`ALTAIR facture ${d.number}`, 140)}</Ustrd></RmtInf>
      </DrctDbtTxInf>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.008.001.${f.version}">
  <CstmrDrctDbtInitn>
    <GrpHdr>
      <MsgId>${f.reference}</MsgId>
      <CreDtTm>${f.createdAt.toISOString().slice(0, 19)}</CreDtTm>
      <NbOfTxs>${f.debits.length}</NbOfTxs>
      <CtrlSum>${total}</CtrlSum>
      <InitgPty><Nm>${name}</Nm></InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>${f.reference}</PmtInfId>
      <PmtMtd>DD</PmtMtd>
      <BtchBookg>true</BtchBookg>
      <NbOfTxs>${f.debits.length}</NbOfTxs>
      <CtrlSum>${total}</CtrlSum>
      <PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl><LclInstrm><Cd>CORE</Cd></LclInstrm><SeqTp>RCUR</SeqTp></PmtTpInf>
      <ReqdColltnDt>${f.collectOn}</ReqdColltnDt>
      <Cdtr><Nm>${name}</Nm></Cdtr>
      <CdtrAcct><Id><IBAN>${f.creditor.iban}</IBAN></Id></CdtrAcct>
      <CdtrAgt>${AGENT}</CdtrAgt>
      <ChrgBr>SLEV</ChrgBr>
      <CdtrSchmeId><Id><PrvtId><Othr><Id>${f.creditor.id}</Id><SchmeNm><Prtry>SEPA</Prtry></SchmeNm></Othr></PrvtId></Id></CdtrSchmeId>${f.debits.map(debit).join("")}
    </PmtInf>
  </CstmrDrctDbtInitn>
</Document>
`;
}
