/**
 * Génère le projet natif (Android + iPhone/iPad) d'une application des stores ALTAIR (v0.333).
 *
 *   node mobile/scripts/build-app.mjs <code> [--android] [--ios]
 *
 * <code> : haccp, planning, marketing, pointeuse ou commande (liste : src/lib/pwa/store-apps.json).
 * Sans --android ni --ios : les deux. Sortie : mobile/build/<code>/ (jamais commité, refait à chaque fois).
 *
 * L'application ouvre le site ALTAIR sur son module (Capacitor, `server.url`) et ajoute « AltairApp/<code> » à son
 * user-agent : le site la garde dans son module (src/proxy.ts) et adapte le menu. Ajouts natifs : icône et écran de
 * démarrage aux couleurs du module, barre d'état, écran « Pas de connexion » avec retour automatique, accès à l'appareil
 * photo (pointage, HACCP), iPad et tablettes Android.
 *
 * Variables : BUILD_NUMBER (numéro de version interne, croissant ; 1 par défaut), APP_VERSION (version affichée ;
 * version d'ALTAIR par défaut).
 *
 * Notifications sur le téléphone (v0.414, APP-003 de l'audit du 13/12/2026), seulement si elles sont configurées :
 *  - Android : ANDROID_GOOGLE_SERVICES_JSON (contenu du fichier google-services.json du projet Firebase d'ALTAIR) ;
 *  - iPhone : ALTAIR_PUSH_IOS=oui (la capacité « Push Notifications » doit être active sur l'identifiant chez Apple,
 *    voir mobile/scripts/apple-register.mjs --push).
 * Sans elles, l'application est construite sans le module de notifications : le site le voit et ne propose rien.
 */
import { bandeClaire } from "./bande-heure-android.mjs";
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { mobilePackage, varianteDe } from "./dependances.mjs";
import { REGLES_EXTRACTION, sansCopie } from "./sauvegarde-android.mjs";

const mobile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(mobile, "..");
const config = JSON.parse(readFileSync(path.join(root, "src/lib/pwa/store-apps.json"), "utf8"));
const args = process.argv.slice(2);
const code = args.find((a) => !a.startsWith("--"));
const app = config.apps.find((a) => a.code === code);
if (!app) {
  console.error(`Application inconnue « ${code ?? ""} ». Choix : ${config.apps.map((a) => a.code).join(", ")}`);
  process.exit(1);
}
const wantAndroid = args.includes("--android") || !args.includes("--ios");
const wantIos = args.includes("--ios") || !args.includes("--android");
const altairVersion = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
const version = process.env.APP_VERSION || altairVersion;
const build = Number(process.env.BUILD_NUMBER || 1);
if (!Number.isInteger(build) || build < 1) throw new Error("BUILD_NUMBER doit être un entier positif");

const url = `${config.host}${app.startUrl}`;
const host = new URL(config.host).hostname;
// Anciennes adresses encore servies (altair.klencio.fr, v0.342) : un lien ou une redirection vers elles reste dans l'application.
const hosts = [host, ...(config.legacyHosts ?? [])];
const googleServices = (process.env.ANDROID_GOOGLE_SERVICES_JSON ?? "").trim();
if (googleServices) JSON.parse(googleServices); // erreur claire si le secret est mal collé
const pushAndroid = wantAndroid && !!googleServices;
const pushIos = wantIos && /^(oui|1|true)$/i.test(process.env.ALTAIR_PUSH_IOS ?? "");
// Le module de notifications n'est ajouté que si toutes les plateformes construites sont configurées (sinon l'appel
// d'enregistrement planterait sur celle qui ne l'est pas).
const push = (pushAndroid || !wantAndroid) && (pushIos || !wantIos) && (pushAndroid || pushIos);
const IVORY = "#f4f0e6";
// Bande de l'heure : le gris de l'en-tête du site (FRAME_COLOR, src/lib/pwa/module-apps.ts), pas l'ivoire de l'ancien design.
const GRIS_EN_TETE = "#f3f4f6";
const dir = path.join(mobile, "build", app.code);
const run = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { cwd: dir, stdio: "inherit", ...opts });

rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

// 1. Projet Capacitor minimal : dépendances de mobile/dependances.json, figées par mobile/lock/ (ARC-22, v0.619).
// `npm ci` installe exactement l'arbre verrouillé ; il échoue si le verrou ne correspond plus (relancer
// node mobile/scripts/verrouiller.mjs après une modification de mobile/dependances.json).
writeFileSync(path.join(dir, "package.json"), JSON.stringify(mobilePackage(push), null, 2));
copyFileSync(path.join(mobile, "lock", varianteDe(push), "package-lock.json"), path.join(dir, "package-lock.json"));
writeFileSync(
  path.join(dir, "capacitor.config.json"),
  JSON.stringify(
    {
      appId: app.bundleId,
      appName: app.storeName,
      webDir: "www",
      backgroundColor: IVORY,
      // Version de l'application dans l'empreinte (AP-07, v0.592) : le site propose la mise à jour d'une version trop ancienne.
      appendUserAgent: `AltairApp/${app.code} AltairAppVersion/${version}`,
      // Zoom à deux doigts permis (AP-15, v0.592) : texte d'une fiche ou d'une photo lisible sans lunettes.
      zoomEnabled: true,
      server: { url, errorPath: "offline.html", allowNavigation: hosts },
      android: { allowMixedContent: false, captureInput: true },
      // Service worker dans l'appli iPhone (audit performance PERF-16, v0.643) : WKWebView ne l'active que pour des
      // « App-Bound Domains » (WKAppBoundDomains d'Info.plist, ci-dessous). Mon planning et la saisie HACCP hors ligne
      // marchent alors comme sur Android. Les autres sites s'ouvrent toujours dans Safari (allowNavigation).
      ios: { contentInset: "never", limitsNavigationsToAppBoundDomains: true },
      plugins: {
        SplashScreen: {
          launchShowDuration: 600,
          launchAutoHide: true,
          backgroundColor: IVORY,
          showSpinner: false,
          androidScaleType: "CENTER_INSIDE",
        },
        // Android 15 et plus : boutons du bas toujours foncés sur fond clair, même téléphone en mode sombre (C11-200).
        SystemBars: { style: "LIGHT" },
        StatusBar: { style: "LIGHT", backgroundColor: GRIS_EN_TETE, overlaysWebView: false },
        ...(push ? { PushNotifications: { presentationOptions: ["badge", "sound", "banner", "list"] } } : {}),
      },
    },
    null,
    2,
  ),
);

// 2. Pages locales : démarrage et « Pas de connexion ».
mkdirSync(path.join(dir, "www"));
const fill = (s) =>
  s.replaceAll("__URL__", url).replaceAll("__COLOR__", app.color).replaceAll("__NAME__", app.storeName);
for (const f of ["index.html", "offline.html"])
  writeFileSync(path.join(dir, "www", f), fill(readFileSync(path.join(mobile, "www", f), "utf8")));

run("npm", ["ci", "--no-audit", "--no-fund", "--loglevel=error"]);

// 3. Icônes et écran de démarrage, à partir de l'emblème ALTAIR (mêmes couleurs que les icônes du site).
const sharp = createRequire(path.join(dir, "package.json"))("sharp");
const base = readFileSync(path.join(root, "public/brand/altair-app-icon.svg"), "utf8");
if (!base.includes('fill="#0C3974"') || !base.includes('fill="#DE3A3A"'))
  throw new Error("Emblème inattendu : couleurs #0C3974 / #DE3A3A introuvables");
const tile = Buffer.from(
  base.replace('fill="#0C3974"', `fill="${app.color}"`).replace('fill="#DE3A3A"', `fill="${app.soft}"`),
);
const assets = path.join(dir, "assets");
mkdirSync(assets);
const emblem = (size) => sharp(tile, { density: 600 }).resize(size, size).png().toBuffer();
const canvas = (size, background, inner) =>
  emblem(Math.round(size * inner)).then((e) =>
    sharp({ create: { width: size, height: size, channels: 4, background } })
      .composite([{ input: e, gravity: "center" }])
      .png(),
  );
// iPhone : plein cadre, sans transparence (Apple refuse une icône transparente).
await (
  await canvas(1024, app.color, 0.92)
)
  .flatten({ background: app.color })
  .toFile(path.join(assets, "icon-only.png"));
// Android : icône adaptative (avant-plan dans la zone sûre, fond de la couleur du module).
await (await canvas(1024, { r: 0, g: 0, b: 0, alpha: 0 }, 0.6)).toFile(path.join(assets, "icon-foreground.png"));
await sharp({ create: { width: 1024, height: 1024, channels: 4, background: app.color } })
  .png()
  .toFile(path.join(assets, "icon-background.png"));
for (const f of ["splash.png", "splash-dark.png"])
  await (await canvas(2732, IVORY, 0.18)).flatten({ background: IVORY }).toFile(path.join(assets, f));

// 4. Projets natifs.
if (wantAndroid) run("npx", ["cap", "add", "android"]);
if (wantIos) run("npx", ["cap", "add", "ios"]);
const platforms = [...(wantAndroid ? ["--android"] : []), ...(wantIos ? ["--ios"] : [])];
run("npx", [
  "capacitor-assets",
  "generate",
  ...platforms,
  "--iconBackgroundColor",
  app.color,
  "--splashBackgroundColor",
  IVORY,
]);

const edit = (file, fn) => {
  const p = path.join(dir, file);
  writeFileSync(p, fn(readFileSync(p, "utf8")));
};
const xml = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("'", "\\'");

if (push && pushAndroid) {
  // Le gabarit Capacitor applique le module Google Services dès que ce fichier existe (android/app/build.gradle).
  writeFileSync(path.join(dir, "android/app/google-services.json"), googleServices);
  edit("android/app/src/main/AndroidManifest.xml", (s) =>
    s.includes("POST_NOTIFICATIONS")
      ? s
      : s.replace(
          /(<uses-permission android:name="android.permission.INTERNET" \/>)/,
          `$1\n    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />`,
        ),
  );
}

// Position pour le pointage au téléphone (AP-03, v0.592) : sans ces droits, la vue web refuse toute demande de position
// et le pointage limité au restaurant échoue. Seulement les applis qui pointent (POINTEUSE, PLANNING).
if (wantAndroid && app.location)
  edit("android/app/src/main/AndroidManifest.xml", (s) =>
    s.includes("ACCESS_FINE_LOCATION")
      ? s
      : s.replace(
          /(<uses-permission android:name="android.permission.INTERNET" \/>)/,
          `$1\n    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />\n    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />\n    <uses-feature android:name="android.hardware.location" android:required="false" />`,
        ),
  );

// Liens d'applis (AP2-03, audit applis v0.705, lot 3) : un lien altair.paris vers une page du module ouvre l'appli
// installée au lieu du navigateur, une fois le site vérifié par Android (/.well-known/assetlinks.json). Seulement les pages
// du module de l'appli, pour qu'un lien ne propose pas les cinq applis.
if (wantAndroid)
  edit("android/app/src/main/AndroidManifest.xml", (s) => {
    if (s.includes("android:autoVerify")) return s;
    const data = app.paths.map((p) => `\n                <data android:pathPrefix="${xml(p)}" />`).join("");
    const filter = `
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" />
                <data android:host="${xml(host)}" />${data}
            </intent-filter>`;
    const at = s.indexOf("</intent-filter>");
    if (at < 0) throw new Error("AndroidManifest.xml inattendu : aucun intent-filter");
    return s.slice(0, at + "</intent-filter>".length) + filter + s.slice(at + "</intent-filter>".length);
  });

if (wantAndroid) {
  // Audit cyber v0.610 (CY-12), complété au tour 16 (C13-063) : ni sauvegarde Google Drive, ni copie vers un nouveau
  // téléphone : le témoin de session de la vue web ne doit pas se retrouver sur un autre appareil.
  mkdirSync(path.join(dir, "android/app/src/main/res/xml"), { recursive: true });
  writeFileSync(path.join(dir, "android/app/src/main/res/xml/altair_extraction.xml"), REGLES_EXTRACTION);
  edit("android/app/src/main/AndroidManifest.xml", sansCopie);
  edit("android/app/src/main/AndroidManifest.xml", (s) =>
    s.includes("android.permission.CAMERA")
      ? s
      : s.replace(
          /(<uses-permission android:name="android.permission.INTERNET" \/>)/,
          `$1\n    <uses-permission android:name="android.permission.CAMERA" />\n    <uses-feature android:name="android.hardware.camera" android:required="false" />`,
        ),
  );
  edit("android/app/src/main/res/values/styles.xml", (s) => bandeClaire(s, GRIS_EN_TETE));
  edit("android/app/src/main/res/values/strings.xml", (s) =>
    s
      .replace(/<string name="app_name">[^<]*<\/string>/, `<string name="app_name">${xml(app.shortName)}</string>`)
      .replace(
        /<string name="title_activity_main">[^<]*<\/string>/,
        `<string name="title_activity_main">${xml(app.storeName)}</string>`,
      ),
  );
  edit("android/app/build.gradle", (s) =>
    s
      .replace(/versionCode \d+/, `versionCode ${build}`)
      .replace(/versionName "[^"]*"/, `versionName "${version}"`)
      // Signature de publication (clé d'envoi Google Play) : lue dans l'environnement au moment de la compilation, jamais écrite ici.
      .replace(
        /    buildTypes \{\n        release \{/,
        `    signingConfigs {
        release {
            if (System.getenv("ANDROID_KEYSTORE_FILE")) {
                storeFile file(System.getenv("ANDROID_KEYSTORE_FILE"))
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS") ?: "upload"
                keyPassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
            }
        }
    }
    buildTypes {
        release {
            if (System.getenv("ANDROID_KEYSTORE_FILE")) signingConfig signingConfigs.release`,
      ),
  );
}

if (wantIos) {
  edit("ios/App/App/Info.plist", (s) => {
    const add = {
      CFBundleDisplayName: app.shortName,
      // Audit UX v0.625 (A5) : l'App Store affichait « Langue : anglais » (modèle Capacitor en anglais).
      CFBundleDevelopmentRegion: "fr",
      NSCameraUsageDescription: app.camera,
      NSPhotoLibraryUsageDescription: "Choisir une photo déjà prise pour l'ajouter dans ALTAIR.",
      ITSAppUsesNonExemptEncryption: false,
      ...(app.location ? { NSLocationWhenInUseUsageDescription: app.location } : {}),
    };
    // PERF-16 : domaines de l'appli (10 au plus pour Apple), nécessaires au service worker de WKWebView.
    const bound = `<key>WKAppBoundDomains</key>\n\t<array>${hosts
      .slice(0, 10)
      .map((h) => `\n\t\t<string>${xml(h)}</string>`)
      .join("")}\n\t</array>`;
    s = /<key>WKAppBoundDomains<\/key>\s*<array>[\s\S]*?<\/array>/.test(s)
      ? s.replace(/<key>WKAppBoundDomains<\/key>\s*<array>[\s\S]*?<\/array>/, bound)
      : s.replace(/<dict>/, `<dict>\n\t${bound}`);
    for (const [k, v] of Object.entries(add)) {
      const value = typeof v === "boolean" ? `<${v}/>` : `<string>${xml(v).replaceAll("\\'", "'")}</string>`;
      const re = new RegExp(`<key>${k}</key>\\s*<(string>[^<]*</string|true/|false/)>`);
      s = re.test(s)
        ? s.replace(re, `<key>${k}</key>\n\t${value}`)
        : s.replace(/<dict>/, `<dict>\n\t<key>${k}</key>\n\t${value}`);
    }
    // Langue déclarée de l'application : français seulement (lu par l'App Store pour la ligne « Langues »).
    if (!s.includes("<key>CFBundleLocalizations</key>"))
      s = s.replace(
        /<dict>/,
        "<dict>\n\t<key>CFBundleLocalizations</key>\n\t<array>\n\t\t<string>fr</string>\n\t</array>",
      );
    return s;
  });
  edit("ios/App/App.xcodeproj/project.pbxproj", (s) =>
    s
      .replace(/developmentRegion = [^;]+;/g, "developmentRegion = fr;")
      .replace(/knownRegions = \(([^)]*)\);/g, (m, inner) =>
        /\bfr\b/.test(inner) ? m : `knownRegions = (${inner.trimEnd()}\n\t\t\t\tfr,\n\t\t\t);`,
      )
      .replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`)
      .replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${build};`)
      // Droit « aps-environment » (notifications) : fichier d'autorisations rattaché à la cible App.
      .replace(/(CURRENT_PROJECT_VERSION = [^;]+;)/g, "$1\n\t\t\t\tCODE_SIGN_ENTITLEMENTS = App/App.entitlements;"),
  );
}

if (wantIos) {
  // Retour en arrière d'un glissement depuis le bord gauche (AP-14, v0.592) : Capacitor ne l'active pas. Le gabarit
  // Capacitor 9 crée la vue web dans CapacitorView.swift (SwiftUI) : il crée maintenant notre sous-classe.
  edit("ios/App/App/CapacitorView.swift", (s) => {
    if (s.includes("AltairBridgeViewController")) return s;
    if (!/\n {8}CAPBridgeViewController\(\)\n/.test(s))
      throw new Error("CapacitorView.swift inattendu : création de CAPBridgeViewController introuvable");
    return `${s.replace(/\n {8}CAPBridgeViewController\(\)\n/, "\n        AltairBridgeViewController()\n")}
class AltairBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        webView?.allowsBackForwardNavigationGestures = true
    }
}
`;
  });
}

if (wantIos)
  // Autorisations de l'appli iPhone : domaines associés (AP2-03, lot 3 : liens universels « applinks » et mots de passe
  // du trousseau « webcredentials » pour altair.paris, vérifiés par /.well-known/apple-app-site-association), et
  // notifications (« aps-environment ») quand elles sont activées.
  writeFileSync(
    path.join(dir, "ios/App/App/App.entitlements"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>com.apple.developer.associated-domains</key>
\t<array>
\t\t<string>applinks:${xml(host)}</string>
\t\t<string>webcredentials:${xml(host)}</string>
\t</array>${
      push && pushIos
        ? `
\t<key>aps-environment</key>
\t<string>production</string>`
        : ""
    }
</dict>
</plist>
`,
  );

if (push && pushIos) {
  // Le jeton de l'iPhone est transmis au module de notifications (documentation de @capacitor/push-notifications).
  edit("ios/App/App/AppDelegate.swift", (s) => {
    if (s.includes("capacitorDidRegisterForRemoteNotifications")) return s;
    const at = s.lastIndexOf("}");
    if (at < 0 || !s.includes("class AppDelegate")) throw new Error("AppDelegate.swift inattendu");
    return `${s.slice(0, at)}
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }
${s.slice(at)}`;
  });
}

run("npx", ["cap", "sync", ...(wantAndroid && !wantIos ? ["android"] : !wantAndroid && wantIos ? ["ios"] : [])]);

// Fiche de l'application à côté du projet (textes des stores).
const listing = path.join(mobile, "store", `${app.code}.md`);
if (existsSync(listing)) cpSync(listing, path.join(dir, "fiche-store.md"));
console.log(`\n${app.storeName} (${app.bundleId}) ${version} (${build}) : ${dir}`);
console.log(
  `Adresse : ${url} · notifications : ${push ? [pushAndroid && "Android", pushIos && "iPhone"].filter(Boolean).join(" + ") : "non"}`,
);
