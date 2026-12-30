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
    fermer_anr
    au_premier_plan || { echo "… application pas au premier plan, relance"; lancer; sleep 3; }
    if ecran | tee "$OUT/$3.xml" | grep -qiE "$1"; then echo "✓ $3"; return 0; fi
    # R1-03 (tour 1, v0.776) : sur main, ce test tourne pendant la mise en ligne du même commit ; altair.paris répond
    # « ALTAIR ne répond pas » une à deux minutes. On attend une fois 4 minutes de plus au lieu d'échouer.
    if [[ -z "${PROLONGE:-}" && "$1" != *"ne répond pas"* ]] && grep -q "ALTAIR ne répond pas" "$OUT/$3.xml"; then
      PROLONGE=1; fin=$((fin + 240)); echo "… site en cours de mise en ligne, attente prolongée de 4 min"
    fi
    sleep 3
  done
  adb exec-out screencap -p > "$OUT/$3.png" || true
  echo "✗ $3 : « $1 » introuvable à l'écran (capture et arbre dans l'artefact). Textes affichés :"
  grep -oE '(text|content-desc)="[^"]+"' "$OUT/$3.xml" | head -30 || true
  adb shell dumpsys connectivity | grep -iE "airplane|NetworkAgentInfo" | head -5 || true
  return 1
}
demarrer() { adb shell am force-stop "$PKG"; lancer; }
# AP2-01 (audit applis v0.705, v0.733) : sur l'émulateur API 35 de GitHub, « Pixel Launcher isn't responding » (ANR de
# l'écran d'accueil, sans lien avec ALTAIR) recouvrait l'application 4 fois sur 6. On masque les fenêtres d'erreur du
# système, on attend que le téléphone ait fini de démarrer, et si une fenêtre « ne répond pas » reste, on la ferme (« Wait »).
fermer_anr() {
  local xml; xml="$(ecran)"
  if grep -qiE "isn.t responding|aerr_wait" <<<"$xml"; then
    local b; b="$(grep -oE '<node[^>]*(resource-id="android:id/aerr_wait"|text="(Wait|Attendre)")[^>]*>' <<<"$xml" | grep -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' | head -1 || true)"
    if [[ -n "$b" ]]; then
      # « tr » ôte le dernier saut de ligne : « read » lit bien les quatre nombres mais rend une erreur, qui arrêtait tout (set -e).
      read -r x1 y1 x2 y2 < <(grep -oE '[0-9]+' <<<"$b" | tr '\n' ' ') || true
      adb shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2)) || true
    else
      adb shell input keyevent KEYCODE_BACK || true
    fi
    echo "… fenêtre « ne répond pas » du système fermée"
    sleep 2
  fi
}
preparer_telephone() {
  adb wait-for-device
  local fin=$((SECONDS + 120))
  until [[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == "1" ]] || (( SECONDS > fin )); do sleep 2; done
  adb shell settings put global hide_error_dialogs 1 || true
  adb shell settings put secure anr_show_background 0 || true
  adb shell input keyevent KEYCODE_WAKEUP || true
  adb shell wm dismiss-keyguard || true
  # Laisser l'écran d'accueil finir de démarrer avant d'ouvrir l'application (cause de l'ANR du lanceur).
  sleep 20
  fermer_anr
}

preparer_telephone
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
# Rien de superflu en haut : ni bande beige, ni trait ou bandeau sous l'heure (demande de Jonas, 29/12/2026).
haut_ecran() { # haut_ecran <nom de la capture> <titre>
  sleep 3
  adb exec-out screencap -p > "$OUT/$1.png" || true
  local densite; densite="$(adb shell wm density | grep -oE '[0-9]+' | tail -1 || true)"
  if [[ -s "$OUT/$1.png" && -n "$densite" ]]; then
    node "$(dirname "$0")/haut-ecran.mjs" "$OUT/$1.png" "$(dirname "$0")/../../mobile/build/$CODE" \
      "$2" "$(node -p "$densite / 160")"
  fi
}
haut_ecran haut "Android ($CODE)"
# Téléphone en mode sombre (C11-200) : la bande de l'heure reste claire.
adb shell cmd uimode night yes >/dev/null
demarrer
attendre "mot de passe" 90 "mode-sombre"
haut_ecran haut-sombre "Android en mode sombre ($CODE)"
adb shell cmd uimode night no >/dev/null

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
