import mqtt from 'mqtt';
import fs from 'fs';
import { pool } from '../config/database.js';

const MQTT_HOST = process.env.MQTT_HOST || 'localhost';
const MQTT_PORT = parseInt(process.env.MQTT_PORT || '1883');
const MQTT_PROTOCOL = process.env.MQTT_PROTOCOL || 'mqtt';
const MQTT_USERNAME = process.env.MQTT_USERNAME;
const MQTT_PASSWORD = process.env.MQTT_PASSWORD;
const MQTT_TOPIC = process.env.MQTT_GPS_TOPIC || 'devices/+/gps';
const MQTT_CLIENT_ID = process.env.MQTT_CLIENT_ID || `microclimat-server-${Date.now()}`;
const MQTT_REJECT_UNAUTHORIZED = process.env.MQTT_REJECT_UNAUTHORIZED !== 'false';
const MQTT_CA_PATH = process.env.MQTT_CA_PATH;
const MQTT_CERT_PATH = process.env.MQTT_CERT_PATH;
const MQTT_KEY_PATH = process.env.MQTT_KEY_PATH;

let client: mqtt.MqttClient | null = null;

const loadTlsOptions = (): Partial<mqtt.IClientOptions> => {
  if (MQTT_PROTOCOL !== 'mqtts' && MQTT_PROTOCOL !== 'wss') {
    return {};
  }

  const tlsOptions: Partial<mqtt.IClientOptions> = {
    rejectUnauthorized: MQTT_REJECT_UNAUTHORIZED
  };

  if (MQTT_CA_PATH && fs.existsSync(MQTT_CA_PATH)) {
    tlsOptions.ca = fs.readFileSync(MQTT_CA_PATH);
  }
  if (MQTT_CERT_PATH && fs.existsSync(MQTT_CERT_PATH)) {
    tlsOptions.cert = fs.readFileSync(MQTT_CERT_PATH);
  }
  if (MQTT_KEY_PATH && fs.existsSync(MQTT_KEY_PATH)) {
    tlsOptions.key = fs.readFileSync(MQTT_KEY_PATH);
  }

  return tlsOptions;
};

export const initMqttClient = () => {
  if (client) {
    console.log('MQTT клиент уже инициализирован');
    return;
  }

  const url = `${MQTT_PROTOCOL}://${MQTT_HOST}:${MQTT_PORT}`;
  console.log(`🛰️  Подключение к MQTT брокеру: ${url}`);

  const options: mqtt.IClientOptions = {
    protocolVersion: 5,
    clientId: MQTT_CLIENT_ID,
    reconnectPeriod: 5000,
    connectTimeout: 10000
  };

  if (MQTT_USERNAME) {
    options.username = MQTT_USERNAME;
  }
  if (MQTT_PASSWORD) {
    options.password = MQTT_PASSWORD;
  }

  const tlsOptions = loadTlsOptions();
  Object.assign(options, tlsOptions);

  client = mqtt.connect(url, options);

  client.on('connect', () => {
    console.log('✅ Подключено к MQTT брокеру');
    client!.subscribe(MQTT_TOPIC, { qos: 1 }, (err) => {
      if (err) {
        console.error('❌ Ошибка подписки на MQTT топик:', err.message);
      } else {
        console.log(`📡 Подписка на топик: ${MQTT_TOPIC}`);
      }
    });
  });

  client.on('message', async (topic, message) => {
    try {
      console.log(`📨 MQTT сообщение: ${topic}`);
      const rawPayload = message.toString();
      await pool.query(
        'INSERT INTO mqtt_log (topic, payload) VALUES ($1, $2)',
        [topic, rawPayload]
      );
      const match = topic.match(/devices\/([^/]+)\/gps/);
      if (!match) return;

      const imeiModem = match[1];
      const payload = JSON.parse(message.toString());
      const latitude = parseFloat(payload.latitude);
      const longitude = parseFloat(payload.longitude);
      const networkTypeRaw = payload.networkType ?? payload.network_type;
      const networkType = typeof networkTypeRaw === 'string' && networkTypeRaw.trim()
        ? networkTypeRaw.trim().toUpperCase()
        : null;
      const signalLevelRaw = payload.signalLevel ?? payload.signal_level;
      const signalLevel = signalLevelRaw !== undefined && signalLevelRaw !== null && Number.isFinite(Number(signalLevelRaw))
        ? Math.trunc(Number(signalLevelRaw))
        : null;

      if (isNaN(latitude) || isNaN(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
        console.warn('⚠️  Некорректные GPS координаты:', payload);
        return;
      }

      const result = await pool.query(
        `UPDATE data_collection_devices
         SET gps_latitude = $1, gps_longitude = $2, gps_updated_at = NOW(),
             network_type = COALESCE($4, network_type),
             signal_level = COALESCE($5, signal_level)
         WHERE imei_modem = $3
         RETURNING id, name`,
        [latitude, longitude, imeiModem, networkType, signalLevel]
      );

      if (result.rows.length > 0) {
        console.log(`🌍 Обновлены GPS координаты для ${result.rows[0].name} (${imeiModem}): ${latitude}, ${longitude}${networkType ? `, ${networkType}` : ''}${signalLevel !== null ? `, ${signalLevel} dBm` : ''}`);
      } else {
        console.warn(`⚠️  Устройство с IMEI ${imeiModem} не найдено`);
      }
    } catch (error) {
      console.error('❌ Ошибка обработки MQTT сообщения:', error);
    }
  });

  client.on('error', (err) => {
    console.error('❌ Ошибка MQTT клиента:', err.message || err);
  });

  client.on('disconnect', () => {
    console.log('🔌 Отключено от MQTT брокера');
  });

  client.on('reconnect', () => {
    console.log('🔄 Переподключение к MQTT брокеру...');
  });
};

export const closeMqttClient = () => {
  if (client) {
    client.end(true);
    client = null;
  }
};
