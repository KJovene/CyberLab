#!/bin/bash
# Contrôle d'une machine : fichiers, comptes, processus et site web. Script de 50 lignes, exécuté par les mesures.
cible=${1:-10.10.0.10}
rapport=/tmp/rapport.txt
presents=0
absents=0

echo "== Fichiers ==" > "$rapport"
for chemin in /etc/passwd /etc/hosts /etc/shadow /etc/absent; do
  nom=${chemin##*/}
  etat=absent
  [ -f "$chemin" ] && etat=présent
  [ "$etat" = présent ] && presents=$((presents + 1))
  [ "$etat" = absent ] && absents=$((absents + 1))
  printf '%-12s %s\n' "$nom" "$etat"
done >> "$rapport"

echo "== Comptes ==" >> "$rapport"
for compte in root recrue inconnu; do
  numero=$(id -u "$compte" 2> /dev/null) || numero="aucun"
  echo "$compte : $numero"
done >> "$rapport"
echo "Joueur : $(whoami), dans $(pwd)" >> "$rapport"

echo "== Processus ==" >> "$rapport"
for nom in bash cron absent; do
  ps -C "$nom" > /dev/null && echo "$nom tourne" || echo "$nom ne tourne pas"
done >> "$rapport"

echo "== Site $cible ==" >> "$rapport"
for page in / /login /absente; do
  reponse=$(curl -s -I "http://$cible$page")
  code=${reponse#* }
  code=${code%% *}
  etat="en panne"
  [ "$code" -lt 500 ] && etat="refusé"
  [ "$code" -lt 300 ] && etat="ouvert"
  printf '%-10s %s %s\n' "$page" "$code" "$etat"
done >> "$rapport"

echo "== Table de $((3 + 4)) ==" >> "$rapport"
for a in {1..5}; do
  for b in {6..7}; do
    echo "$a x $b = $((a * b))"
  done
done | cat -n >> "$rapport"

cat "$rapport"
echo "Total : $((presents + absents))" | cat
echo "Bilan : $presents présents, $absents absents"
