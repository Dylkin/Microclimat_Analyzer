# Настройка MQTT брокера Eclipse Mosquitto

Для приёма GPS координат от устройств сбора информации используется MQTT брокер Eclipse Mosquitto с TLS и авторизацией.

## Структура

```
mqtt/
├── mosquitto.conf              # конфигурация брокера
├── acl                         # права доступа (ACL)
├── passwd                      # файл с паролями
├── certs/                      # TLS сертификаты
│   ├── ca.crt
│   ├── server.crt
│   └── server.key
├── docker-compose.mosquitto.yml
└── README.md
```

## Быстрый старт (production-ready)

```bash
# 1. Перейти в директорию
cd mqtt

# 2. Сгенерировать TLS сертификаты
./generate-certs.sh

# 3. Создать пользователей
mosquitto_passwd -c passwd backend
mosquitto_passwd -b passwd device <device_password>

# 4. Запустить брокер
docker-compose -f docker-compose.mosquitto.yml up -d
```

## 1. Генерация TLS сертификатов

### Вариант A: Самоподписанные сертификаты (для тестирования)

```bash
cd mqtt/certs

# CA ключ и сертификат
openssl genrsa -out ca.key 2048
openssl req -new -x509 -days 365 -key ca.key -out ca.crt -subj "/C=RU/O=Microclimat/CN=Microclimat CA"

# Серверный ключ и сертификат
openssl genrsa -out server.key 2048
openssl req -new -key server.key -out server.csr -subj "/C=RU/O=Microclimat/CN=mqtt.example.com"
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt -days 365
```

### Вариант B: Сертификаты от Let's Encrypt (для продакшена)

Используйте действующие сертификаты для вашего домена:

- `fullchain.pem` → `certs/server.crt`
- `privkey.pem` → `certs/server.key`
- `chain.pem` → `certs/ca.crt`

## 2. Создание пользователей

```bash
# Пользователь для бэкенда (только чтение GPS)
mosquitto_passwd -c mqtt/passwd backend
# введите сильный пароль

# Пользователь для устройств (только публикация GPS)
mosquitto_passwd -b mqtt/passwd device <device_password>
```

## 3. Запуск через Docker

```bash
docker-compose -f mqtt/docker-compose.mosquitto.yml up -d
```

## 4. Настройка бэкенда

В `.env` приложения:

```env
MQTT_HOST=localhost
MQTT_PORT=8883
MQTT_PROTOCOL=mqtts
MQTT_USERNAME=backend
MQTT_PASSWORD=<сильный_пароль_backend>
MQTT_GPS_TOPIC=devices/+/gps
MQTT_CLIENT_ID=microclimat-server-1
MQTT_CA_PATH=./mqtt/certs/ca.crt
MQTT_REJECT_UNAUTHORIZED=true
```

Если используете самоподписанный сертификат для тестирования:

```env
MQTT_REJECT_UNAUTHORIZED=false
```

## 5. Настройка устройства

| Параметр | Значение |
|---|---|
| Хост | ваш домен или IP |
| Порт | `8883` |
| Протокол | MQTT v5.0 или MQTT 3.1.1 |
| TLS/SSL | Включено |
| CA сертификат | `ca.crt` (для самоподписанных) |
| Username | `device` |
| Password | пароль из шага 2 |
| Client ID | IMEI модема |
| Publish topic | `devices/{IMEI}/gps` |
| QoS | `1` |
| Payload | `{"latitude":55.7558,"longitude":37.6173}` |

## Чеклист безопасности

- [ ] Отключён анонимный доступ (`allow_anonymous false`)
- [ ] Включена авторизация по логину/паролю (`password_file`)
- [ ] Настроены ACL: устройства могут только публиковать, бэкенд только читать
- [ ] Используется TLS на порту `8883`
- [ ] Используются сертификаты от доверенного CA (Let's Encrypt) в продакшене
- [ ] Пароли backend и device разные и сложные
- [ ] Порт `1883` закрыт фаерволом или отключён в конфиге
- [ ] Файлы `passwd`, `*.key` недоступны для чтения другим пользователям
