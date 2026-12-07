import express from 'express';
import { pool } from '../config/database.js';
import { upsertMqttUser, deleteMqttUser } from '../services/mqttDeviceAuth.js';

const router = express.Router();

const mapRow = (row: any) => ({
  id: row.id,
  name: row.name,
  imeiModem: row.imei_modem,
  password: row.password,
  gpsLatitude: row.gps_latitude,
  gpsLongitude: row.gps_longitude,
  gpsUpdatedAt: row.gps_updated_at,
  networkType: row.network_type,
  signalLevel: row.signal_level,
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

// GET /api/data-collection-devices - Получить все устройства сбора информации
router.get('/', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, imei_modem, password, gps_latitude, gps_longitude, gps_updated_at, network_type, signal_level, created_at, updated_at
       FROM data_collection_devices
       ORDER BY name ASC`
    );

    res.json(result.rows.map(mapRow));
  } catch (error) {
    console.error('Error fetching data collection devices:', error);
    res.status(500).json({ error: 'Ошибка получения устройств сбора информации' });
  }
});

// GET /api/data-collection-devices/:id - Получить устройство по ID
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      `SELECT id, name, imei_modem, password, gps_latitude, gps_longitude, gps_updated_at, network_type, signal_level, created_at, updated_at
       FROM data_collection_devices
       WHERE id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Устройство сбора информации не найдено' });
    }

    res.json(mapRow(result.rows[0]));
  } catch (error) {
    console.error('Error fetching data collection device:', error);
    res.status(500).json({ error: 'Ошибка получения устройства сбора информации' });
  }
});

// POST /api/data-collection-devices - Создать устройство сбора информации
router.post('/', async (req, res) => {
  try {
    const { name, imeiModem, password } = req.body;

    if (!name || !imeiModem || !password) {
      return res.status(400).json({ error: 'Наименование, IMEI модема и пароль обязательны' });
    }

    const existingCheck = await pool.query(
      'SELECT id FROM data_collection_devices WHERE name = $1 OR imei_modem = $2',
      [name, imeiModem]
    );

    if (existingCheck.rows.length > 0) {
      return res.status(409).json({ error: 'Устройство с таким наименованием или IMEI модема уже существует' });
    }

    const result = await pool.query(
      `INSERT INTO data_collection_devices (name, imei_modem, password)
       VALUES ($1, $2, $3)
       RETURNING id, name, imei_modem, password, gps_latitude, gps_longitude, gps_updated_at, created_at, updated_at`,
      [name, imeiModem, password]
    );

    try {
      await upsertMqttUser(imeiModem, password);
    } catch (mqttError) {
      console.error('Error creating MQTT user:', mqttError);
      await pool.query('DELETE FROM data_collection_devices WHERE id = $1', [result.rows[0].id]);
      return res.status(500).json({ error: 'Не удалось создать MQTT-пользователя для устройства' });
    }

    res.status(201).json(mapRow(result.rows[0]));
  } catch (error: any) {
    console.error('Error creating data collection device:', error);
    if (error.code === '23505') {
      return res.status(409).json({ error: 'Устройство с таким наименованием или IMEI модема уже существует' });
    }
    res.status(500).json({ error: 'Ошибка создания устройства сбора информации' });
  }
});

// PUT /api/data-collection-devices/:id - Обновить устройство сбора информации
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { name, imeiModem, password } = req.body;

    const existingCheck = await pool.query(
      'SELECT id, imei_modem, password FROM data_collection_devices WHERE id = $1',
      [id]
    );

    if (existingCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Устройство сбора информации не найдено' });
    }

    const oldDevice = existingCheck.rows[0];

    if (name === undefined && imeiModem === undefined && password === undefined) {
      return res.status(400).json({ error: 'Нет данных для обновления' });
    }

    if (name !== undefined && !name.trim()) {
      return res.status(400).json({ error: 'Наименование не может быть пустым' });
    }

    if (imeiModem !== undefined && !imeiModem.trim()) {
      return res.status(400).json({ error: 'IMEI модема не может быть пустым' });
    }

    if (password !== undefined && !password.trim()) {
      return res.status(400).json({ error: 'Пароль не может быть пустым' });
    }

    const duplicateCheck = await pool.query(
      'SELECT id FROM data_collection_devices WHERE id != $1 AND (name = $2 OR imei_modem = $3)',
      [id, name, imeiModem]
    );

    if (duplicateCheck.rows.length > 0) {
      return res.status(409).json({ error: 'Устройство с таким наименованием или IMEI модема уже существует' });
    }

    const updates: string[] = [];
    const values: any[] = [];
    let paramCount = 1;

    if (name !== undefined) {
      updates.push(`name = $${paramCount++}`);
      values.push(name);
    }
    if (imeiModem !== undefined) {
      updates.push(`imei_modem = $${paramCount++}`);
      values.push(imeiModem);
    }
    if (password !== undefined) {
      updates.push(`password = $${paramCount++}`);
      values.push(password);
    }

    updates.push(`updated_at = NOW()`);
    values.push(id);

    const result = await pool.query(
      `UPDATE data_collection_devices
       SET ${updates.join(', ')}
       WHERE id = $${paramCount}
       RETURNING id, name, imei_modem, password, gps_latitude, gps_longitude, gps_updated_at, created_at, updated_at`,
      values
    );

    const updatedDevice = result.rows[0];
    const imeiChanged = imeiModem !== undefined && imeiModem !== oldDevice.imei_modem;
    const passwordChanged = password !== undefined && password !== oldDevice.password;

    if (imeiChanged || passwordChanged) {
      try {
        if (imeiChanged) {
          await deleteMqttUser(oldDevice.imei_modem);
        }
        await upsertMqttUser(updatedDevice.imei_modem, updatedDevice.password);
      } catch (mqttError) {
        console.error('Error updating MQTT user:', mqttError);
        return res.status(500).json({ error: 'Не удалось обновить MQTT-пользователя для устройства' });
      }
    }

    res.json(mapRow(updatedDevice));
  } catch (error: any) {
    console.error('Error updating data collection device:', error);
    if (error.code === '23505') {
      return res.status(409).json({ error: 'Устройство с таким наименованием или IMEI модема уже существует' });
    }
    res.status(500).json({ error: 'Ошибка обновления устройства сбора информации' });
  }
});

// DELETE /api/data-collection-devices/:id - Удалить устройство сбора информации
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const check = await pool.query('SELECT imei_modem FROM data_collection_devices WHERE id = $1', [id]);
    if (check.rows.length === 0) {
      return res.status(404).json({ error: 'Устройство сбора информации не найдено' });
    }
    const imeiModem = check.rows[0].imei_modem;

    await pool.query('DELETE FROM data_collection_devices WHERE id = $1', [id]);

    try {
      await deleteMqttUser(imeiModem);
    } catch (mqttError) {
      console.error('Error deleting MQTT user:', mqttError);
      // Не возвращаем ошибку, т.к. устройство уже удалено из БД
    }

    res.status(204).send();
  } catch (error) {
    console.error('Error deleting data collection device:', error);
    res.status(500).json({ error: 'Ошибка удаления устройства сбора информации' });
  }
});

// POST /api/data-collection-devices/:id/gps - Обновить GPS координаты устройства
router.post('/:id/gps', async (req, res) => {
  try {
    const { id } = req.params;
    const { latitude, longitude } = req.body;

    if (latitude === undefined || longitude === undefined) {
      return res.status(400).json({ error: 'Широта и долгота обязательны' });
    }

    const lat = parseFloat(latitude);
    const lon = parseFloat(longitude);

    if (isNaN(lat) || isNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return res.status(400).json({ error: 'Неверные значения широты или долготы' });
    }

    const result = await pool.query(
      `UPDATE data_collection_devices
       SET gps_latitude = $1, gps_longitude = $2, gps_updated_at = NOW()
       WHERE id = $3
       RETURNING id, name, imei_modem, password, gps_latitude, gps_longitude, gps_updated_at, created_at, updated_at`,
      [lat, lon, id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Устройство сбора информации не найдено' });
    }

    res.json(mapRow(result.rows[0]));
  } catch (error) {
    console.error('Error updating GPS coordinates:', error);
    res.status(500).json({ error: 'Ошибка обновления GPS координат' });
  }
});

export default router;
