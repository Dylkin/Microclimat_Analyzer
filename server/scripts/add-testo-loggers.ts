import { pool } from '../config/database.js';
import dotenv from 'dotenv';

dotenv.config();

async function addTestoLoggers() {
  try {
    console.log('Добавление логгеров Testo 174T и Testo 174H...');

    // Проверяем, существует ли таблица measurement_equipment
    const tableCheck = await pool.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_schema = 'public' 
        AND table_name = 'measurement_equipment'
      )
    `);

    if (!tableCheck.rows[0].exists) {
      console.error('Таблица measurement_equipment не найдена. Сначала создайте таблицу.');
      process.exit(1);
    }

    // Наименования, которые уже есть в справочнике (в т.ч. у реальных приборов
    // с настоящими серийными номерами) — их не дублируем.
    const existingNamesResult = await pool.query(
      `SELECT name FROM measurement_equipment WHERE name ~ '^DL-[0-9]+$'`
    );
    const existingNames = new Set(existingNamesResult.rows.map((r: any) => r.name));

    // Добавляем 100 логгеров Testo 174T (DL-001 до DL-100)
    console.log('Добавление 100 логгеров Testo 174T...');
    const testo174TValues: string[] = [];
    const testo174TParams: any[] = [];
    let paramIndex = 1;

    for (let n = 1; n <= 100; n++) {
      const name = `DL-${String(n).padStart(3, '0')}`;
      if (existingNames.has(name)) continue;
      const serialNumber = name;
      
      testo174TValues.push(`($${paramIndex++}, $${paramIndex++}, $${paramIndex++})`);
      testo174TParams.push('Testo 174T', name, serialNumber);
    }

    if (testo174TParams.length > 0) {
      await pool.query(`
        INSERT INTO measurement_equipment (type, name, serial_number)
        VALUES ${testo174TValues.join(', ')}
        ON CONFLICT (serial_number) DO NOTHING
      `, testo174TParams);
      console.log(`✓ Добавлено ${testo174TParams.length / 3} логгеров Testo 174T`);
    } else {
      console.log('⏭️  Все наименования DL-001..DL-100 уже существуют, Testo 174T не добавляем');
    }

    // Добавляем 100 логгеров Testo 174H (DL-201 до DL-300)
    console.log('Добавление 100 логгеров Testo 174H...');
    const testo174HValues: string[] = [];
    const testo174HParams: any[] = [];
    paramIndex = 1;

    for (let n = 1; n <= 100; n++) {
      const name = `DL-${String(n + 200).padStart(3, '0')}`;
      if (existingNames.has(name)) continue;
      const serialNumber = name;
      
      testo174HValues.push(`($${paramIndex++}, $${paramIndex++}, $${paramIndex++})`);
      testo174HParams.push('Testo 174H', name, serialNumber);
    }

    if (testo174HParams.length > 0) {
      await pool.query(`
        INSERT INTO measurement_equipment (type, name, serial_number)
        VALUES ${testo174HValues.join(', ')}
        ON CONFLICT (serial_number) DO NOTHING
      `, testo174HParams);
      console.log(`✓ Добавлено ${testo174HParams.length / 3} логгеров Testo 174H`);
    } else {
      console.log('⏭️  Все наименования DL-201..DL-300 уже существуют, Testo 174H не добавляем');
    }

    // Проверяем количество добавленных записей
    const countResult = await pool.query(`
      SELECT type, COUNT(*) as count
      FROM measurement_equipment
      WHERE type IN ('Testo 174T', 'Testo 174H')
      GROUP BY type
    `);

    console.log('\nИтоговая статистика:');
    countResult.rows.forEach((row: any) => {
      console.log(`  ${row.type}: ${row.count} записей`);
    });

    console.log('\n✅ Все логгеры успешно добавлены!');
    process.exit(0);
  } catch (error: any) {
    console.error('Ошибка при добавлении логгеров:', error);
    console.error('Детали:', {
      message: error.message,
      code: error.code,
      detail: error.detail
    });
    process.exit(1);
  }
}

addTestoLoggers();


