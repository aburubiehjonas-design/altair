import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  buildDpaeXml,
  dpaeXmlCheck,
  latin1Bytes,
  nirKeyValid,
  splitNir,
  urssafText,
  type DpaeXmlInput,
} from "@/lib/team/dpae-xml";
import {
  DPAE_API,
  authBody,
  parseDpaeAr,
  authenticate,
  deposit,
  downloadReturn,
  dpaeCredentials,
  dpaeTransportStatus,
  extractFluxId,
  listReturns,
  parseReturns,
} from "@/lib/integrations/dpae";

// Données fictives uniquement (aucun vrai salarié, aucun vrai identifiant).
const base: DpaeXmlInput = {
  employer: {
    siret: "12345678900007",
    legalName: "Exemple Café SAS",
    apeCode: "56.10A",
    urssafCode: "999",
    street: "1 rue de l'Exemple",
    postalCode: "75011",
    city: "Paris",
  },
  employee: {
    birthName: "Fictivé",
    usualName: "Fictivé",
    firstName: "Léa Marie",
    gender: "F",
    nir: "2 95 03 69 123 456 51",
    birthDate: "1995-03-01",
    birthPlace: "Lyon",
    birthDepartment: "69",
  },
  contract: {
    nature: "CDI",
    startDate: "2026-12-14",
    hireTime: "09:30",
    endDate: null,
    healthServiceCode: "123",
    trialDays: 60,
  },
};
const today = "2026-12-10";

const SOC = {
  authorization: "DSNLogin jeton=JETON",
  depositAuthorization: "DSNLogin jeton=JETON",
  concentrateur: false,
};

describe("Fichier DPAE officiel (XML format 120)", () => {
  it("fiche complète : aucun contrôle en échec", () => {
    expect(dpaeXmlCheck(base, today)).toEqual([]);
  });

  it("fichier de test : indicateur 1, balises dans l'ordre du schéma, texte normalisé", () => {
    const xml = buildDpaeXml(base, { test: true, today });
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="ISO-8859-1"\?>/);
    expect(xml).toContain("<FR_DUE_Upload.Test.Indicator>1</FR_DUE_Upload.Test.Indicator>");
    expect(xml).toContain("<rxorg:FR_Organization.APE.Code>5610A</rxorg:FR_Organization.APE.Code>");
    expect(xml).toContain("<rxpers:FR_PersonIdentity.Surname.Text>FICTIVE</rxpers:FR_PersonIdentity.Surname.Text>");
    expect(xml).not.toContain("UsualName"); // nom d'usage identique au nom de naissance
    expect(xml).toContain(
      "<rxpers:FR_PersonIdentity.ChristianName.Text>LEA</rxpers:FR_PersonIdentity.ChristianName.Text>",
    );
    expect(xml).toContain(
      "<rxpers:FR_PersonIdentity.ChristianName.Text>MARIE</rxpers:FR_PersonIdentity.ChristianName.Text>",
    );
    expect(xml).toContain("<rxpers:FR_PersonIdentity.Sex.Code>2</rxpers:FR_PersonIdentity.Sex.Code>");
    expect(xml).toContain("<rxpers:FR_NNI.NIR.Identifier>2950369123456</rxpers:FR_NNI.NIR.Identifier>");
    expect(xml).toContain("<rxpers:FR_NNI.NIRKey.Text>51</rxpers:FR_NNI.NIRKey.Text>");
    expect(xml).toContain("<FR_Contract.StartContract.Time>09:30:00</FR_Contract.StartContract.Time>");
    expect(xml).not.toContain("EndContract"); // CDI
    expect(xml).toContain("<FR_Contract.TrialTime.Text>60</FR_Contract.TrialTime.Text>");
    expect(xml).toContain(
      "<rxpadr:FR_PostalAddress.StreetDesignation.Text>1 RUE DE L&apos;EXEMPLE</rxpadr:FR_PostalAddress.StreetDesignation.Text>",
    );
    const order = [
      "Test.Indicator",
      "SIRET.Identifier",
      "Designation.Text",
      "APE.Code",
      "URSSAF.Code",
      "StreetDesignation",
      "Town.Text",
      "Postal.Code",
      "Surname.Text",
      "ChristianName",
      "Sex.Code",
      "NIR.Identifier",
      "Birth.Date",
      "Birth.Town",
      "Birth_Department",
      "StartContract.Date",
      "StartContract.Time",
      "Nature.Code",
      "HealthService",
      "TrialTime",
    ];
    const pos = order.map((t) => xml.indexOf(t));
    expect(pos.every((p) => p > 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
    expect(() => latin1Bytes(xml)).not.toThrow();
  });

  it("déclaration réelle seulement sur demande explicite (120) ; CDD avec date de fin", () => {
    const xml = buildDpaeXml(
      { ...base, contract: { ...base.contract, nature: "CDD", endDate: "2027-03-31", trialDays: null } },
      { test: false, today },
    );
    expect(xml).toContain("<FR_DUE_Upload.Test.Indicator>120</FR_DUE_Upload.Test.Indicator>");
    expect(xml).toContain("<FR_Contract.EndContract.Date>2027-03-31</FR_Contract.EndContract.Date>");
    expect(xml).not.toContain("TrialTime");
  });

  it("contrôles de l'URSSAF : chaque rubrique manquante avec son code, rien n'est inventé", () => {
    const codes = (x: DpaeXmlInput) => dpaeXmlCheck(x, today).map((a) => a.code);
    expect(codes({ ...base, employer: { ...base.employer, urssafCode: null } })).toEqual(["02"]);
    expect(codes({ ...base, contract: { ...base.contract, healthServiceCode: null } })).toEqual(["50"]);
    expect(codes({ ...base, contract: { ...base.contract, hireTime: null } })).toEqual(["35"]);
    expect(codes({ ...base, contract: { ...base.contract, startDate: "2028-01-01" } })).toEqual(["35"]);
    expect(codes({ ...base, contract: { ...base.contract, nature: "CDD", endDate: null } })).toEqual(["46"]);
    expect(codes({ ...base, employee: { ...base.employee, birthDepartment: null } })).toEqual(["47"]);
    expect(codes({ ...base, employee: { ...base.employee, nir: "2 95 03 69 123 456 52" } })).toEqual(["38"]);
    expect(codes({ ...base, employee: { ...base.employee, gender: "M" } })).toEqual(["38"]); // NIR féminin
    expect(codes({ ...base, employee: { ...base.employee, nir: null } })).toEqual([]); // NIR facultatif
    expect(codes({ ...base, employer: { ...base.employer, postalCode: "7501" } })).toEqual(["07"]);
    // Enregistré « 75 011 » avant la v0.13740 : le code est bon, l'espace ne bloque plus la déclaration (C11-142).
    expect(codes({ ...base, employer: { ...base.employer, postalCode: "75 011" } })).toEqual([]);
    expect(() =>
      buildDpaeXml({ ...base, employer: { ...base.employer, urssafCode: null } }, { test: true, today }),
    ).toThrow(/Code URSSAF/);
  });

  it("NIR : 13 ou 15 caractères, Corse 2A/2B, clé contrôlée", () => {
    expect(splitNir("2 95 03 69 123 456 51")).toEqual({ id: "2950369123456", key: "51" });
    expect(splitNir("2950369123456")).toEqual({ id: "2950369123456", key: null });
    expect(splitNir("12345")).toBeNull();
    expect(nirKeyValid("2950369123456", "51")).toBe(true);
    expect(splitNir("1 85 05 2A 123 456 00")?.id).toBe("185052A123456");
  });

  it("texte URSSAF : majuscules sans accents, caractères interdits retirés", () => {
    expect(urssafText("Zoé d'Anjou-Gœthe", /[A-Z' .&-]/)).toBe("ZOE D'ANJOU-GOETHE");
    expect(urssafText("Café « Le Sud »", /[A-Z0-9 ]/)).toBe("CAFE LE SUD");
  });
});

describe("Connecteur API DPAE", () => {
  const env = {
    DPAE_URSSAF_SIRET: "12345678900007",
    DPAE_URSSAF_NOM: "Exemple",
    DPAE_URSSAF_PRENOM: "Alex",
    DPAE_URSSAF_MOTDEPASSE: "motdepasse-fictif",
  };

  it("sans identifiants : préparation ; avec : envoi par l'API, essai sauf DPAE_URSSAF_TEST=non (RHP-21)", () => {
    expect(dpaeTransportStatus({}).mode).toBe("preparation");
    // Valeurs posées par le déploiement depuis les secrets GitHub : en base64 (accents et signes sans risque).
    const b64 = (v: string) => Buffer.from(v, "utf8").toString("base64");
    expect(
      dpaeCredentials({
        DPAE_URSSAF_SIRET: "12345678901234",
        DPAE_URSSAF_NOM_B64: b64("Aburubieh"),
        DPAE_URSSAF_PRENOM_B64: b64("Jérôme"),
        DPAE_URSSAF_MOTDEPASSE_B64: b64("a|b&c\\d=é"),
      }),
    ).toEqual({ siret: "12345678901234", nom: "Aburubieh", prenom: "Jérôme", motdepasse: "a|b&c\\d=é" });
    expect(dpaeCredentials({ ...env, DPAE_URSSAF_SIRET: "123" })).toBeNull();
    expect(dpaeTransportStatus(env)).toMatchObject({ mode: "api", test: true });
    expect(dpaeTransportStatus({ ...env, DPAE_URSSAF_TEST: "non" })).toMatchObject({ mode: "api", test: false });
    expect(dpaeTransportStatus({ ...env, DPAE_URSSAF_TEST: "oui" })).toMatchObject({ mode: "api", test: true });
  });

  it("accusé de réception : codes retour et référence lus, doublon ou erreur = non enregistrée", () => {
    expect(
      parseDpaeAr(
        "<FR_Contract.Error1.Text>00</FR_Contract.Error1.Text><FR_Contract.Error2.Text>0</FR_Contract.Error2.Text><FR_Contract.FileReference.Text>AB123456</FR_Contract.FileReference.Text>",
      ),
    ).toEqual({ error1: "00", error2: "0", reference: "AB123456", registered: true });
    expect(
      parseDpaeAr(
        "<FR_Contract.Error1.Text>00</FR_Contract.Error1.Text><FR_Contract.Error2.Text>99</FR_Contract.Error2.Text>",
      ).registered,
    ).toBe(true);
    expect(
      parseDpaeAr(
        "<FR_Contract.Error1.Text>00</FR_Contract.Error1.Text><FR_Contract.Error2.Text>98</FR_Contract.Error2.Text>",
      ).registered,
    ).toBe(false);
    expect(
      parseDpaeAr(
        "<FR_Contract.Error1.Text>11</FR_Contract.Error1.Text><FR_Contract.Error2.Text>0</FR_Contract.Error2.Text>",
      ).registered,
    ).toBe(false);
    expect(parseDpaeAr("").registered).toBe(false);
  });

  it("authentification au format de l'API DSN, service 25", async () => {
    const body = authBody(dpaeCredentials(env)!);
    expect(body).toBe(
      "<identifiants><siret>12345678900007</siret><nom>Exemple</nom><prenom>Alex</prenom><motdepasse>motdepasse-fictif</motdepasse><service>25</service></identifiants>",
    );
    const calls: [string, RequestInit | undefined][] = [];
    const ok = async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return new Response("JETON123=", { status: 200 });
    };
    expect(await authenticate(dpaeCredentials(env)!, ok)).toEqual({
      authorization: "DSNLogin jeton=JETON123=",
      depositAuthorization: "DSNLogin jeton=JETON123=",
      concentrateur: false,
    });
    expect(calls[0]![0]).toBe(DPAE_API.authUrl);
    await expect(authenticate(dpaeCredentials(env)!, async () => new Response("", { status: 401 }))).rejects.toThrow(
      /Identifiants URSSAF refusés/,
    );
  });

  it("dépôt : jeton en en-tête, AEE (200) ou avis de rejet (422)", async () => {
    let auth = "";
    const f = async (url: string, init?: RequestInit) => {
      auth = String((init?.headers as Record<string, string>).Authorization);
      expect(url).toBe(DPAE_API.depositUrl);
      return new Response("<aee><idflux>F1abc</idflux></aee>", { status: 200 });
    };
    const r = await deposit(SOC, new Uint8Array([60]), f);
    expect(auth).toBe("DSNLogin jeton=JETON");
    expect(r).toMatchObject({ accepted: true, fluxId: "F1abc" });
    const rej = await deposit(
      SOC,
      new Uint8Array([60]),
      async () => new Response('<are idflux="F2x"/>', { status: 422 }),
    );
    expect(rej).toMatchObject({ accepted: false, fluxId: "F2x" });
    await expect(deposit(SOC, new Uint8Array([60]), async () => new Response("", { status: 500 }))).rejects.toThrow(
      /code 500/,
    );
  });

  it("concentrateur : service 98, employeur dans l'en-tête, port 8443, dépôt compressé", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const f = async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(url === DPAE_API.authUrl ? "JETON" : "<aee><idflux>F1</idflux></aee>");
    };
    const s = await authenticate(
      { ...dpaeCredentials(env)!, declarant: { siret: "99999999900001", nom: "Resto", prenom: "Zoé" } },
      f,
    );
    expect(String(calls[0]!.init!.body)).toContain("<siret>12345678900007</siret>");
    expect(String(calls[0]!.init!.body)).toContain("<service>98</service>");
    const id = Buffer.from("99999999900001;Resto;Zoe", "utf8").toString("base64");
    expect(s).toEqual({
      authorization: "DSNLogin concentrateur=JETON",
      depositAuthorization: `DSNLogin concentrateur=JETON,declarant=${id}`,
      concentrateur: true,
    });
    await deposit(s, new Uint8Array([60, 97]), f);
    await listReturns(s, "F1", f);
    await downloadReturn(s, `${DPAE_API.downloadUrl}/telecharger-retour/1.0/F1/2`, f);
    await downloadReturn(s, `${DPAE_API.downloadUrl}:8443/telecharger-retour/1.0/F1/2`, f);
    expect(calls.slice(1).map((c) => c.url)).toEqual([
      "https://depot.dpae-edi.urssaf.fr:8443/deposer-dsn/1.0/",
      "https://consultation.dpae-edi.urssaf.fr:8443/lister-retours-flux/1.0/F1",
      "https://telechargement.dpae-edi.urssaf.fr:8443/telecharger-retour/1.0/F1/2",
      "https://telechargement.dpae-edi.urssaf.fr:8443/telecharger-retour/1.0/F1/2",
    ]);
    const h = calls[1]!.init!.headers as Record<string, string>;
    expect(h.Authorization).toContain(",declarant=");
    expect((calls[2]!.init!.headers as Record<string, string>).Authorization).toBe("DSNLogin concentrateur=JETON");
    expect(h["Content-Encoding"]).toBe("gzip");
    expect(gunzipSync(calls[1]!.init!.body as Uint8Array).toString()).toBe("<a");
  });

  it("retours : liste lue, téléchargement limité au domaine de l'URSSAF", async () => {
    const xml =
      "<retours><flux><id>F1abc</id><retour><publication>20261210103000</publication><nature>10</nature><statut>OK</statut><id>1</id><url>https://telechargement.dpae-edi.urssaf.fr/telecharger-retour/1.0/F1abc/1</url></retour><retour><nature>41</nature><statut>OK</statut><id>2</id></retour></flux></retours>";
    expect(parseReturns(xml).map((r) => [r.nature, r.statut])).toEqual([
      ["10", "OK"],
      ["41", "OK"],
    ]);
    expect(extractFluxId(xml)).toBe("F1abc");
    const list = await listReturns(SOC, "F1abc", async (url) => {
      expect(url).toBe(`${DPAE_API.consultationUrl}/lister-retours-flux/1.0/F1abc`);
      return new Response(xml);
    });
    expect(list).toHaveLength(2);
    await expect(listReturns(SOC, "../x", async () => new Response(""))).rejects.toThrow(/invalide/);
    await expect(downloadReturn(SOC, "https://exemple.test/x", async () => new Response(""))).rejects.toThrow(/refusé/);
  });
});
