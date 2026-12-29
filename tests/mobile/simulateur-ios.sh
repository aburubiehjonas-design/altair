#!/usr/bin/env bash
# Lancement réel d'une application des stores dans le simulateur iPhone (AP2-02, audit applis v0.705, v0.733).
# Avant, l'iPhone était seulement compilé. Usage (CI macOS) : tests/mobile/simulateur-ios.sh <code> <App.app>
# 1. L'application s'installe et démarre dans un iPhone simulé.
# 2. Après 30 s, elle tourne toujours (pas de plantage au démarrage) et aucun rapport de plantage n'est écrit.
# 3. Une capture de l'écran est gardée en artefact.
# 4. Sur cette capture, rien n'est posé entre l'heure et la page (haut-ecran.mjs).
set -euo pipefail
CODE="$1"; APP="$2"; BUNDLE="fr.ajm.altair.$CODE"
OUT="${RUNNER_TEMP:-/tmp}/simulateur-$CODE"; mkdir -p "$OUT"

# Le plus récent iPhone disponible dans le Xcode du runner.
UDID="$(xcrun simctl list devices available -j | node -e '
  const d = JSON.parse(require("fs").readFileSync(0, "utf8")).devices;
  const ios = Object.keys(d).filter((k) => k.includes("iOS")).sort().reverse();
  for (const k of ios) { const p = d[k].find((x) => /^iPhone/.test(x.name)); if (p) { console.log(p.udid); break; } }
')"
[[ -n "$UDID" ]] || { echo "✗ aucun iPhone simulé disponible"; xcrun simctl list devices available; exit 1; }
echo "iPhone simulé : $UDID"
xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl install "$UDID" "$APP"
echo "✓ installée ($BUNDLE)"
DEBUT="$(date +%s)"
PID="$(xcrun simctl launch "$UDID" "$BUNDLE" | awk -F': ' '{print $2}')"
[[ -n "$PID" ]] || { echo "✗ l'application ne démarre pas"; exit 1; }
echo "✓ application lancée (processus $PID)"
sleep 30
xcrun simctl io "$UDID" screenshot "$OUT/ecran.png" >/dev/null 2>&1 || true
# Liste lue d'abord : `launchctl list | grep -q` coupait le tube dès la ligne trouvée et, avec pipefail, échouait
# (« signal 13: Broken pipe ») alors que l'appli tournait (v0.795).
SERVICES="$(xcrun simctl spawn "$UDID" launchctl list 2>/dev/null || true)"
if [[ "$SERVICES" != *"UIKitApplication:$BUNDLE"* ]]; then
  echo "✗ l'application s'est arrêtée dans les 30 s"
  exit 1
fi
echo "✓ toujours ouverte après 30 s"
# Rapports de plantage écrits depuis le lancement (simulateur : dossier de l'utilisateur du Mac).
CRASH="$(find "$HOME/Library/Logs/DiagnosticReports" -newermt "@$DEBUT" \( -name "App*.ips" -o -name "App*.crash" \) 2>/dev/null | head -1 || true)"
if [[ -n "$CRASH" ]]; then
  cp "$CRASH" "$OUT/"
  echo "✗ rapport de plantage : $(basename "$CRASH")"; exit 1
fi
echo "✓ aucun plantage"
# 4. Rien de superflu en haut : ni bande beige, ni trait ou bandeau sous l'heure (demande de Jonas, 29/12/2026).
if [[ -s "$OUT/ecran.png" ]]; then
  node "$(dirname "$0")/haut-ecran.mjs" "$OUT/ecran.png" "$(dirname "$0")/../../mobile/build/$CODE" "iPhone ($CODE)" 3
fi
xcrun simctl shutdown "$UDID" || true
