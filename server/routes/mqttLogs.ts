import express from 'express';
import { pool } from '../config/database.js';

const router = express.Router();

const extractImeiFromTopic = (topic: string): string | null => {
  const match = topic.match(/devices\/([^/]+)\/gps/);
  return match ? match[1] : null;
};

const mapLogRow = (row: any) => ({
  id: row.id,
  topic: row.topic,
  payload: row.payload,
  imei: extractImeiFromTopic(row.topic),
  receivedAt: row.received_at
});

router.get('/', async (req, res) => {
  try {
    const rawLimit = req.query.limit;
    const parsedLimit = typeof rawLimit === 'string' ? parseInt(rawLimit, 10) : NaN;
    const limit = Number.isFinite(parsedLimit) ? Math.min(500, Math.max(1, parsedLimit)) : 100;

    const topicFilter = typeof req.query.topic === 'string' ? req.query.topic.trim() : '';
    const imeiFilter = typeof req.query.imei === 'string' ? req.query.imei.trim() : '';
    const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom.trim() : '';
    const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo.trim() : '';

    const conditions: string[] = [];
    const params: any[] = [];
    let paramIndex = 1;

    if (topicFilter) {
      conditions.push(`topic ILIKE $${paramIndex++}`);
      params.push(`%${topicFilter}%`);
    }
    if (imeiFilter) {
      conditions.push(`topic ILIKE $${paramIndex++}`);
      params.push(`%devices/${imeiFilter}/gps%`);
    }
    if (dateFrom) {
      conditions.push(`received_at >= $${paramIndex++}::date`);
      params.push(dateFrom);
    }
    if (dateTo) {
      conditions.push(`received_at < ($${paramIndex++}::date + INTERVAL '1 day')`);
      params.push(dateTo);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await pool.query(
      `SELECT id, topic, payload, received_at
       FROM mqtt_log
       ${whereClause}
       ORDER BY received_at DESC
       LIMIT $${paramIndex}`,
      [...params, limit]
    );

    res.json({ items: result.rows.map(mapLogRow) });
  } catch (error) {
    console.error('Error fetching MQTT logs:', error);
    res.status(500).json({ error: 'Ошибка загрузки MQTT лога' });
  }
});

export default router;
