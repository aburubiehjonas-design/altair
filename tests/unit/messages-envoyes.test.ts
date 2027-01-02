/** E-mails et notifications relus mot à mot (audit 360°, C11-110 à C11-112) : dates, accords, prix et phrases sans ambiguïté. */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { freeEndingMail, invoiceMail } from "@/lib/mail/billing-messages";
import { appInstallMail, ibanChangeMail, signatureDoneMail, signatureReminderMail } from "@/lib/mail/messages";
import { brandedHtml, textToHtml } from "@/lib/mail/layout";
import { dateFr, premierDuMois } from "@/lib/format/premier-du-mois";
import { pluriel } from "@/lib/format/pluriel";
import { depuisAppareil } from "@/lib/services/account/login-devices";
import { AUTO_CREDIT_COMMENT } from "@/lib/services/finance/credit-requests-commun";
import { creditRequestEmailText } from "@/lib/services/finance/credit-requests-lecture";
import { advanceNotice } from "@/lib/services/team/payroll-deductions";
import { periodLabel } from "@/lib/services/team/planning-signatures-commun";

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sources(path.join(dir, e.name))
      : /\.tsx?$/.test(e.name)
        ? [path.join(dir, e.name).split(path.sep).join("/")]
        : [],
  );
/** Options d'une date avec le mois en lettres : `{ day: "numeric", month: "long" }`, `{ dateStyle: "full" }`. */
const EN_LETTRES = /\{[^{}]*?(?:month: "(?:long|short)"|dateStyle: "(?:full|long|medium)")[^{}]*\}/g;

describe("le premier du mois s'écrit « 1er »", () => {
  it("mois en toutes lettres et abrégé", () => {
    const d = new Date("2026-12-01T12:00:00Z");
    expect(dateFr({ dateStyle: "full", timeStyle: "short", timeZone: "Europe/Paris" }).format(d)).toBe(
      "mardi 1er décembre 2026 à 13:00",
    );
    expect(dateFr({ day: "numeric", month: "short", timeZone: "UTC" }).format(d)).toBe("1er déc.");
    expect(premierDuMois("21 déc.")).toBe("21 déc.");
    expect(premierDuMois("11 déc. 01:00")).toBe("11 déc. 01:00");
  });
  it("un mois en lettres ne va jamais avec un jour sur deux chiffres (« mardi 01 déc. »)", () => {
    const fautes = sources("src").flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/\{[^{}]*day: "2-digit"[^{}]*\}/g)]
        .filter((m) => /month: "(short|long)"/.test(m[0]))
        .map((m) => `${f} : ${m[0].replace(/\s+/g, " ")}`),
    );
    expect(fautes).toEqual([]);
  });
  it("aucune page n'écrit une date en lettres sans passer par dateFr ou premierDuMois", () => {
    const fautes = sources("src").flatMap((f) => {
      if (f === "src/lib/format/premier-du-mois.ts") return [];
      const s = readFileSync(f, "utf8");
      return [...s.matchAll(EN_LETTRES)]
        .filter((m) => /dateStyle|day:/.test(m[0]))
        .filter(
          (m) =>
            !/premierDuMois\(|dateFr\(|1er|fmt\(|inFrench\(/.test(
              s.slice(Math.max(0, m.index - 260), m.index + m[0].length + 160),
            ),
        )
        .map((m) => `${f} : ${m[0].replace(/\s+/g, " ")}`);
    });
    // Formats nommés de l'accueil : `frDate` y remplace le « 1 » par « 1er », plus bas dans le même fichier.
    expect(fautes.filter((x) => !x.startsWith("src/lib/home/dates.ts"))).toEqual([]);
  });
});

describe("messages envoyés", () => {
  const mail = { firstName: "Léa", sender: "Le Bistrot" };
  it("un appareil inconnu ou nommé se lit dans une phrase", () => {
    expect(depuisAppareil(null)).toBe("depuis un appareil inconnu");
    expect(depuisAppareil("Mozilla/5.0 (iPhone)")).toBe("depuis un iPhone");
    expect(depuisAppareil("Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537")).toBe("depuis Chrome sur Windows");
  });
  it("un IBAN retiré ne dit pas que le salaire est versé dessus", () => {
    expect(ibanChangeMail({ ...mail, what: "L'IBAN de votre fiche salarié a été retiré" }).text).not.toContain(
      "C'est sur ce compte",
    );
    expect(ibanChangeMail({ ...mail, what: "L'IBAN de votre fiche salarié a été changé" }).text).toContain(
      "C'est sur ce compte que votre salaire est versé.",
    );
  });
  it("deux applications à installer : « les applications »", () => {
    const o = { ...mail, organization: "Courrier", access: "RH et planning", password: "existing" as const };
    const a = { name: "ALTAIR Planning", link: "https://exemple.test/a" };
    const b = { name: "ALTAIR Pointeuse", link: "https://exemple.test/b" };
    expect(appInstallMail({ ...o, apps: [a, b] }).text).toContain("Installez les applications sur");
    expect(appInstallMail({ ...o, apps: [a] }).text).toContain("Installez l'application sur");
  });
  it("la fin de l'essai donne le dernier jour gratuit, pas « la veille du »", () => {
    const { text } = freeEndingMail({
      name: "Léa",
      organization: "Le Bistrot",
      link: "https://exemple.test",
      offer: "essai",
      until: new Date("2027-07-31T22:00:00Z"),
      reused: false,
    });
    expect(text).toContain("votre accès est gratuit jusqu'au 31 juillet 2027 compris.");
  });
  it("un avoir s'écrit sans signe moins", () => {
    const { text } = invoiceMail({
      name: "Léa",
      organization: "Le Bistrot",
      link: "",
      invoice: {
        number: "ALT-2027-0029",
        kind: "avoir",
        place: "Le Bistrot",
        ttcCents: -29880,
        periodStart: "2027-05-01",
        periodEnd: "2027-05-31",
        dueOn: "2027-05-15",
        debit: null,
        iban: null,
      },
    });
    expect(text).toMatch(/l'avoir ALT-2027-0029 de 298,80/);
  });
  it("une demande d'avoir écrit les centimes des prix", () => {
    const line = {
      label: "Tomates",
      reason: "abime",
      quantity: "2.000",
      unit: "kg",
      unitPriceHt: "3.2000",
      amountHt: "6.40",
      expectedUnitPriceHt: null,
      deliveredUnitPriceHt: null,
      note: null,
    };
    const r = {
      req: { number: "DA-1", totalHt: "6.40", comment: null },
      order: null,
      invoice: null,
      establishmentName: "Le Bistrot",
      lines: [
        { line, supplierRef: null },
        { line: { ...line, unitPriceHt: "0.1234" }, supplierRef: null },
      ],
    } as unknown as Parameters<typeof creditRequestEmailText>[0];
    const { body } = creditRequestEmailText(r, "Le Bistrot");
    expect(body).toContain("2 kg × 3,20 € = 6,40 € HT");
    expect(body).toContain("2 kg × 0,1234 €");
  });
  it("la note écrite par ALTAIR pour l'équipe ne part pas au fournisseur", () => {
    const demande = (comment: string) =>
      creditRequestEmailText(
        {
          req: { number: "DA-2", totalHt: "8.00", comment },
          order: null,
          invoice: null,
          establishmentName: "Le Bistrot",
          lines: [],
        } as unknown as Parameters<typeof creditRequestEmailText>[0],
        "Le Bistrot",
      ).body;
    expect(AUTO_CREDIT_COMMENT).toMatch(/^Créée automatiquement/);
    expect(demande(AUTO_CREDIT_COMMENT)).not.toContain("Créée automatiquement");
    expect(demande("Livreur prévenu")).toContain("Commentaire : Livreur prévenu");
  });
  it("les e-mails de signature mènent à l'onglet Documents, pas à un écran qui n'existe pas", () => {
    const at = new Date("2026-12-27T09:00:00Z");
    const base = { firstName: "Léa", title: "Avenant", organization: "Le Bistrot", sender: "Le Bistrot" };
    for (const { text } of [
      signatureReminderMail({ ...base, space: true, link: "https://exemple.test/s", expiresAt: at }),
      signatureDoneMail({ ...base, space: true, signedAt: at, forEmployer: false, employee: "Léa" }),
    ]) {
      expect(text).toContain("onglet Documents");
      expect(text).not.toContain("Mon profil");
    }
  });
  it("une demande d'acompte dit de quelle paie il s'agit", () => {
    const { body } = advanceNotice({ firstName: "Léa", lastName: "Fictive" }, "300.00", "2026-10");
    expect(body).toMatch(/sur la paie d'octobre 2026$/);
  });
  it("une période n'écrit le mois et l'année qu'une fois, sauf quand ils changent", () => {
    expect(periodLabel("semaine", "2027-02-01", "2027-02-07")).toBe("semaine du 1er au 7 février 2027");
    expect(periodLabel("semaine", "2026-11-30", "2026-12-06")).toBe("semaine du 30 novembre au 6 décembre 2026");
    expect(periodLabel("semaine", "2026-12-28", "2027-01-03")).toBe("semaine du 28 décembre 2026 au 3 janvier 2027");
    expect(periodLabel("mois", "2027-02-01", "2027-02-28")).toBe("mois de février 2027");
  });
  it("un grand nombre garde son espace des milliers", () => {
    expect(pluriel(5000, "écart")).toMatch(/^5\s000 écarts$/);
    expect(pluriel(999, "écart")).toBe("999 écarts");
  });
});

describe("e-mails vus au téléphone", () => {
  it("un guillemet, un « : » ou « e-mail » ne se coupe pas en bout de ligne", () => {
    const html = textToHtml("L'accès « Espace salarié » : répondez à cet e-mail.");
    expect(html).toContain("«\u00a0Espace salarié\u00a0»\u00a0:");
    expect(html).toContain('<span style="white-space:nowrap">e-mail</span>');
    // Une adresse n'est jamais touchée.
    expect(textToHtml("Écrivez à mon-e-mail@exemple.fr")).toContain("mon-e-mail@exemple.fr");
  });
  it("le bouton dit où il mène", () => {
    const bouton = (chemin: string) => />([^<]+)<\/a>/.exec(textToHtml(`https://exemple.test${chemin}`))?.[1];
    expect(bouton("/signer#jeton=abc")).toBe("Lire et signer");
    expect(bouton("/ma-reservation/abc123")).toBe("Voir ma réservation");
    expect(bouton("/mon-planning?date=2026-12-28")).toBe("Voir mon planning");
    expect(bouton("/mon-planning/signer?periode=mois&debut=2026-12-01")).toBe("Voir et signer mon planning");
    expect(bouton("/mon-planning/documents")).toBe("Voir mes documents");
    expect(bouton("/reputation/reponses")).not.toBe("Voir l'avis");
    expect(bouton("/page/inconnue")).toBe("Ouvrir le lien");
  });
  it("planning de la semaine : un bloc par jour, le changement à part, un horaire jamais coupé (tour 260)", () => {
    const html = textToHtml(
      "Bonjour,\n\n- lundi 4 janvier : 11:00 – 15:00 (pause 30 min) (modifié, avant 09:00 – 12:00 (pause 10 min))\n- jeudi 7 janvier : plus de shift (modifié)\n\n- lundi : un autre texte\n- et la suite",
    );
    const vu = html
      .replace(/<br>/g, "|")
      .replace(/<\/tr>/g, "\n")
      .replace(/<[^>]+>/g, "");
    expect(vu).toContain(
      "Lundi 4 janvier|11:00 – 15:00 (pause 30 min)|Modifié, avant 09:00 – 12:00 (pause 10 min)\nJeudi 7 janvier|Plus de shift|Modifié\n",
    );
    expect(html.match(/white-space:nowrap">\d{2}:\d{2} – /g)).toHaveLength(2);
    expect(vu).toContain("- lundi\u00a0: un autre texte|- et la suite");
    expect(textToHtml("- lundi 4 janvier : <b>x</b>")).toContain("&lt;b&gt;");
  });
  it("« Envoyé avec ALTAIR » n'est écrit qu'une fois", () => {
    const html = brandedHtml(
      "Bonjour,\n\nLe Bistrot\n— Envoyé avec ALTAIR. Pour répondre, répondez simplement à cet e-mail.",
      {
        subject: "Essai",
        sender: "Le Bistrot",
        platform: false,
      },
    );
    expect(html.match(/Envoyé avec/g)).toHaveLength(1);
    expect(html).toContain("Pour répondre, répondez simplement");
  });
});
