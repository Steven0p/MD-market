#!/bin/sh
# Sètifika pou yon sèvè sou rezo lokal magazen an (pa gen domèn piblik).
#   sh certs/self-signed.sh 192.168.1.10 pos.local
# Sa kreye yon ti otorite (ca.crt) ak sètifika sèvè a (fullchain.pem + privkey.pem) pou 825 jou.
# Enstale ca.crt sou chak aparèy (Windows: "Autorités de certification racines de confiance";
# Android: Paramèt > Sekirite > Enstale yon sètifika) pou navigatè ak aplikasyon yo aksepte HTTPS la.
set -eu
cd "$(dirname "$0")"
[ $# -ge 1 ] || { echo "Itilizasyon: $0 <IP oswa non> [lòt non…]"; exit 2; }

SAN=""
for name in "$@"; do
  case "$name" in
    *[!0-9.]*) SAN="${SAN:+$SAN,}DNS:$name" ;;
    *) SAN="${SAN:+$SAN,}IP:$name" ;;
  esac
done

umask 077
if [ ! -f ca.key ]; then
  openssl req -x509 -new -nodes -newkey rsa:2048 -sha256 -days 3650 \
    -keyout ca.key -out ca.crt -subj "/CN=MD Market POS lokal CA"
fi
openssl req -new -nodes -newkey rsa:2048 -keyout privkey.pem -out server.csr -subj "/CN=$1"
printf 'subjectAltName=%s\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' "$SAN" > server.ext
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 825 -sha256 \
  -extfile server.ext -out server.crt
cat server.crt ca.crt > fullchain.pem
rm -f server.csr server.ext server.crt
chmod 644 fullchain.pem ca.crt
echo "OK: certs/fullchain.pem, certs/privkey.pem. Enstale certs/ca.crt sou kès yo ($SAN)."
