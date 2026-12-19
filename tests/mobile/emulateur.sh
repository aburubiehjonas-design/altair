#!/usr/bin/env bash
# Lancement réel d'une application des stores dans l'émulateur Android (lot 6 de l'audit du code, v0.488).
# Usage (CI, émulateur démarré) : tests/mobile/emulateur.sh <code> <apk>
# 1. L'application s'installe, démarre et ouvre ALTAIR sur son module (page de connexion du site en ligne).
# 2. Hors ligne (mode avion), elle affiche sa page de secours « Pas de connexion » au lieu d'une erreur du navigateur.
# 3. Aucun plantage (FATAL EXCEPTION) dans le journal du téléphone.
set -euo pipefail
CODE="$1"; APK="$2"; PKG="fr.ajm.altair.$CODE"
OUT="${RUNNER_TEMP:-/tmp}/emulateur-$CODE"; mkdir -p "$OUT"

ecran() { adb shell uiautomator dump /sdcard/ecran.xml >/dev/null 2>&1 || true; adb exec-out cat /sdcard/ecran.xml 2>/dev/null || true; }
au_premier_plan() { adb shell dumpsys window 2>/dev/null | grep -E "mCurrentFocus|mFocusedApp" | grep -q "$PKG"; }
lancer() { adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1 || true; }
attendre() { # attendre <motif> <secondes> <nom> : relance l'application si le téléphone revient à l'accueil
  local fin=$((SECONDS + $2))
  while (( SECONDS < fin )); do
    au_premier_plan || { echo "… application pas au premier plan, relance"; lancer; sleep 3; }
    if ecran | tee "$OUT/$3.xml" | grep -qiE "$1"; then echo "✓ $3"; return 0; fi
    sleep 3
  done
  adb exec-out screencap -p > "$OUT/$3.png" || true
  echo "✗ $3 : « $1 » introuvable à l'écran (capture et arbre dans l'artefact). Textes affichés :"
  grep -oE '(text|content-desc)="[^"]+"' "$OUT/$3.xml" | head -30 || true
  adb shell dumpsys connectivity | grep -iE "airplane|NetworkAgentInfo" | head -5 || true
  return 1
}
demarrer() { adb shell am force-stop "$PKG"; lancer; }

adb logcat -c
adb install -r "$APK" >/dev/null
echo "✓ installée ($PKG)"
# Pointage au téléphone (AP-03, v0.592) : POINTEUSE et PLANNING déclarent la position, les autres non.
if [[ "$CODE" == "pointeuse" || "$CODE" == "planning" ]]; then
  adb shell dumpsys package "$PKG" | grep -q "android.permission.ACCESS_FINE_LOCATION" \
    && echo "✓ position déclarée" || { echo "✗ droit de position absent du manifeste"; exit 1; }
fi

demarrer
attendre "mot de passe" 90 "ouverture-en-ligne"
adb shell pidof "$PKG" >/dev/null && echo "✓ application lancée"

adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable || true
adb shell svc data disable || true
sleep 5
demarrer
# Page de l'application (jamais l'erreur du navigateur). Dans l'émulateur, le WebView se croit parfois encore en ligne en
# mode avion : la page affiche alors « ALTAIR ne répond pas », qui est aussi sa page de secours.
attendre "Pas de connexion internet|ALTAIR ne répond pas|se reconnecte à ALTAIR" 60 "hors-ligne"
adb shell cmd connectivity airplane-mode disable
adb shell svc wifi enable || true
adb shell svc data enable || true

adb logcat -d > "$OUT/logcat.txt"
# Seuls les plantages du processus de l'application comptent (pas ceux de l'outil de lecture d'écran UiAutomation).
if grep -A2 "FATAL EXCEPTION" "$OUT/logcat.txt" | grep -q "Process: $PKG"; then
  echo "✗ plantage de l'application dans le journal"; grep -A20 "FATAL EXCEPTION" "$OUT/logcat.txt" | head -40; exit 1
fi
echo "✓ aucun plantage"
