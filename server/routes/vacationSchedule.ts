import express from 'express';
import { pool } from '../config/database.js';

const router = express.Router();

const isUuid = (s: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

const parseDate = (value: unknown): string | null => {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [yy, mm, dd] = s.split('-').map(Number);
  const d = new Date(yy, mm - 1, dd);
  if (d.getFullYear() !== yy || d.getMonth() !== mm - 1 || d.getDate() !== dd) return null;
  return s;
};

const daysBetweenInclusive = (startDate: string, endDate: string): number => {
  const start = new Date(startDate + 'T00:00:00');
  const end = new Date(endDate + 'T00:00:00');
  const diffMs = end.getTime() - start.getTime();
  return Math.floor(diffMs / (1000 * 60 * 60 * 24)) + 1;
};

const getYearFromDate = (dateStr: string): number => {
  return Number(dateStr.slice(0, 4));
};

const formatDate = (value: unknown): string => {
  if (value == null) return '';
  if (typeof value === 'string') return value.length >= 10 ? value.slice(0, 10) : value;
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(value);
  return s.length >= 10 ? s.slice(0, 10) : s;
};

interface PeriodRow {
  id: string;
  position_id: string;
  start_date: string;
  end_date: string;
  year: number;
  days_count: number;
  created_at: string;
  updated_at: string;
}

const mapPeriod = (row: PeriodRow) => ({
  id: row.id,
  positionId: row.position_id,
  startDate: formatDate(row.start_date),
  endDate: formatDate(row.end_date),
  year: row.year,
  daysCount: Number(row.days_count),
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

router.get('/', async (req, res) => {
  try {
    const rawYear = req.query.year;
    const year = typeof rawYear === 'string' ? parseInt(rawYear, 10) : new Date().getFullYear();
    if (!Number.isFinite(year)) {
      return res.status(400).json({ error: 'Укажите корректный год' });
    }

    const departmentsResult = await pool.query(
      'SELECT id, name, is_default, created_at, updated_at FROM staff_departments ORDER BY name ASC'
    );
    const positionsResult = await pool.query(
      `SELECT id, department_id, name, salary, salary_effective_from, is_default, archived, employee_count, vacation_days, created_at, updated_at
       FROM staff_positions ORDER BY name ASC`
    );
    const periodsResult = await pool.query(
      `SELECT id, position_id, start_date, end_date, year, days_count, created_at, updated_at
       FROM staff_vacation_periods WHERE year = $1 ORDER BY start_date ASC`,
      [year]
    );

    const periodsByPosition = new Map<string, PeriodRow[]>();
    for (const row of periodsResult.rows) {
      const bucket = periodsByPosition.get(row.position_id) || [];
      bucket.push(row);
      periodsByPosition.set(row.position_id, bucket);
    }

    const positionsByDepartment = new Map<string, any[]>();
    for (const row of positionsResult.rows) {
      const bucket = positionsByDepartment.get(row.department_id) || [];
      const periods = (periodsByPosition.get(row.id) || []).map(mapPeriod);
      const usedDays = periods.reduce((sum, p) => sum + p.daysCount, 0);
      bucket.push({
        id: row.id,
        departmentId: row.department_id,
        name: row.name,
        salary: Number(row.salary),
        salaryEffectiveFrom: formatDate(row.salary_effective_from),
        isDefault: row.is_default,
        archived: row.archived === true,
        employeeCount: Number(row.employee_count ?? 1),
        vacationDays: Number(row.vacation_days ?? 28),
        usedDays,
        remainingDays: Math.max(0, Number(row.vacation_days ?? 28) - usedDays),
        periods
      });
      positionsByDepartment.set(row.department_id, bucket);
    }

    const departments = departmentsResult.rows.map((row) => ({
      id: row.id,
      name: row.name,
      isDefault: row.is_default,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      positions: positionsByDepartment.get(row.id) || []
    }));

    res.json({ year, departments });
  } catch (error) {
    console.error('Error fetching vacation schedule:', error);
    res.status(500).json({ error: 'Ошибка загрузки плана-графика отпусков' });
  }
});

const validatePeriodInput = async (
  positionId: string,
  startDate: string,
  endDate: string,
  year: number,
  excludeId?: string
): Promise<{ ok: false; error: string } | { ok: true; daysCount: number; vacationDays: number }> => {
  const positionResult = await pool.query(
    'SELECT vacation_days FROM staff_positions WHERE id = $1',
    [positionId]
  );
  if (positionResult.rows.length === 0) return { ok: false, error: 'Должность не найдена' };
  const vacationDays = Number(positionResult.rows[0].vacation_days ?? 28);

  const daysCount = daysBetweenInclusive(startDate, endDate);
  if (daysCount <= 0) return { ok: false, error: 'Дата окончания должна быть не раньше даты начала' };

  const overlapResult = await pool.query(
    `SELECT id FROM staff_vacation_periods
     WHERE position_id = $1 AND year = $2 AND ($3::text IS NULL OR id::text <> $3::text)
       AND start_date <= $4 AND end_date >= $5`,
    [positionId, year, excludeId || null, endDate, startDate]
  );
  if (overlapResult.rows.length > 0) {
    return { ok: false, error: 'Выбранный период пересекается с уже существующим отпуском' };
  }

  const totalResult = await pool.query(
    `SELECT COALESCE(SUM(days_count), 0) AS total FROM staff_vacation_periods
     WHERE position_id = $1 AND year = $2 AND ($3::text IS NULL OR id::text <> $3::text)`,
    [positionId, year, excludeId || null]
  );
  const alreadyUsed = Number(totalResult.rows[0].total ?? 0);
  if (alreadyUsed + daysCount > vacationDays) {
    return { ok: false, error: `Превышен лимит отпуска (${vacationDays} дней). Уже запланировано ${alreadyUsed} дней, выбрано ${daysCount}.` };
  }

  return { ok: true, daysCount, vacationDays };
};

router.post('/periods', async (req, res) => {
  try {
    const positionId = typeof req.body?.positionId === 'string' ? req.body.positionId.trim() : '';
    const startDate = parseDate(req.body?.startDate);
    const endDate = parseDate(req.body?.endDate);
    let year = Number(req.body?.year);

    if (!isUuid(positionId)) return res.status(400).json({ error: 'Некорректная должность' });
    if (!startDate || !endDate) return res.status(400).json({ error: 'Укажите даты начала и окончания отпуска' });
    if (!Number.isFinite(year)) year = getYearFromDate(startDate);

    const validation = await validatePeriodInput(positionId, startDate, endDate, year);
    if (!validation.ok) return res.status(400).json({ error: validation.error });

    const result = await pool.query(
      `INSERT INTO staff_vacation_periods (position_id, start_date, end_date, year, days_count)
       VALUES ($1, $2::date, $3::date, $4, $5)
       RETURNING id, position_id, start_date, end_date, year, days_count, created_at, updated_at`,
      [positionId, startDate, endDate, year, validation.daysCount]
    );
    res.status(201).json(mapPeriod(result.rows[0]));
  } catch (error) {
    console.error('Error creating vacation period:', error);
    res.status(500).json({ error: 'Ошибка создания периода отпуска' });
  }
});

router.put('/periods/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return res.status(400).json({ error: 'Некорректный идентификатор периода' });

    const positionId = typeof req.body?.positionId === 'string' ? req.body.positionId.trim() : '';
    const startDate = parseDate(req.body?.startDate);
    const endDate = parseDate(req.body?.endDate);
    let year = Number(req.body?.year);

    if (!isUuid(positionId)) return res.status(400).json({ error: 'Некорректная должность' });
    if (!startDate || !endDate) return res.status(400).json({ error: 'Укажите даты начала и окончания отпуска' });
    if (!Number.isFinite(year)) year = getYearFromDate(startDate);

    const existingResult = await pool.query('SELECT id FROM staff_vacation_periods WHERE id = $1', [id]);
    if (existingResult.rows.length === 0) return res.status(404).json({ error: 'Период не найден' });

    const validation = await validatePeriodInput(positionId, startDate, endDate, year, id);
    if (!validation.ok) return res.status(400).json({ error: validation.error });

    const result = await pool.query(
      `UPDATE staff_vacation_periods
       SET position_id = $1, start_date = $2::date, end_date = $3::date, year = $4, days_count = $5, updated_at = NOW()
       WHERE id = $6
       RETURNING id, position_id, start_date, end_date, year, days_count, created_at, updated_at`,
      [positionId, startDate, endDate, year, validation.daysCount, id]
    );
    res.json(mapPeriod(result.rows[0]));
  } catch (error) {
    console.error('Error updating vacation period:', error);
    res.status(500).json({ error: 'Ошибка обновления периода отпуска' });
  }
});

router.delete('/periods/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return res.status(400).json({ error: 'Некорректный идентификатор периода' });

    const result = await pool.query('DELETE FROM staff_vacation_periods WHERE id = $1 RETURNING id', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Период не найден' });
    res.status(204).send();
  } catch (error) {
    console.error('Error deleting vacation period:', error);
    res.status(500).json({ error: 'Ошибка удаления периода отпуска' });
  }
});

export default router;
