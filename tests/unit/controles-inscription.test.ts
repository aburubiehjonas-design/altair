import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { premiereFaute } from "@/lib/structure/controles-inscription";
import { signupSchema } from "@/lib/services/account/signup";

const saisie = (cases: Record<string, string>) => {
  const f = new FormData();
  for (const [nom, valeur] of Object.entries(cases)) f.set(nom, valeur);
  return f;
};
const obligatoires = {
  companyName: "SAS Essai",
  establishmentName: "Essai",
  city: "Paris",
  firstName: "Lou",
  lastName: "Essai",
  email: "lou@exemple.fr",
  password: "Tilleul-Vert-48-Zinc",
  acceptTerms: true,
};

describe("inscription : la faute est montrée sur sa case, avant l'envoi (chantier 09, tour 49)", () => {
  const FAUTES: [string, string, string][] = [
    ["siret", "123 456 789 00012", "SIRET invalide"],
    ["siret", "123", "14 chiffres attendus"],
    ["vatNumber", "FR12", "Numéro de TVA invalide"],
    ["vatNumber", "12", "ex. FR12345678901"],
    ["contactEmail", "contact@exemple", "E-mail de la société"],
    ["contactPhone", "12", "Téléphone de la société"],
    ["postalCode", "750", "5 chiffres"],
    ["apeCode", "abc", "Code APE"],
    ["idcc", "19", "IDCC"],
  ];
  it.each(FAUTES)("%s « %s » : même refus à l'écran et sur le serveur", (champ, valeur, message) => {
    const ecran = premiereFaute(saisie({ email: "lou@exemple.fr", [champ]: valeur }));
    expect(ecran).toMatchObject({ field: champ, error: expect.stringContaining(message) });
    const [serveur] = signupSchema.safeParse({ ...obligatoires, [champ]: valeur }).error!.issues;
    expect(serveur).toMatchObject({ path: [champ], message: ecran!.error });
  });

  it("cases vides ou justes, avec leurs espaces : rien à signaler, et le serveur range la valeur", () => {
    const bonnes = {
      siret: "732 829 320 00074",
      vatNumber: "fr 44 732 829 320",
      contactPhone: "01 23 45 67 89",
      postalCode: "75 001",
      apeCode: "5610a",
      idcc: " 1979 ",
    };
    expect(premiereFaute(saisie({}))).toBeNull();
    expect(premiereFaute(saisie(bonnes))).toBeNull();
    expect(signupSchema.parse({ ...obligatoires, ...bonnes })).toMatchObject({
      siret: "73282932000074",
      vatNumber: "FR44732829320",
      postalCode: "75001",
      idcc: "1979",
      contactEmail: null,
    });
  });

  it("l'e-mail de la société recopie celui du compte : c'est la case du compte qui est montrée", () => {
    expect(premiereFaute(saisie({ email: "lou@exemple", contactEmail: "lou@exemple" }))?.field).toBe("email");
  });

  it("une case repliée s'ouvre quand le navigateur la refuse : le bouton semblait ne rien faire", () => {
    expect(readFileSync("src/app/inscription/signup-form.tsx", "utf8")).toMatch(
      /onInvalidCapture=[\s\S]{0,500}ouvrirAutour\(el\)/,
    );
  });
});
