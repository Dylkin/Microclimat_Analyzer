#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CERTS_DIR="$SCRIPT_DIR/certs"

mkdir -p "$CERTS_DIR"
cd "$CERTS_DIR"

echo "Генерация самоподписанных TLS сертификатов для Mosquitto..."

# CA
openssl genrsa -out ca.key 2048
openssl req -new -x509 -days 365 -key ca.key -out ca.crt \
  -subj "/C=RU/O=Microclimat/CN=Microclimat CA"

# Server
openssl genrsa -out server.key 2048
openssl req -new -key server.key -out server.csr \
  -subj "/C=RU/O=Microclimat/CN=localhost"
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -out server.crt -days 365

# Cleanup
rm -f server.csr ca.srl

echo "✅ Сертификаты созданы в $CERTS_DIR"
echo "   ca.crt   - корневой сертификат (установите на устройства и укажите в MQTT_CA_PATH)"
echo "   server.crt, server.key - серверные сертификаты"
