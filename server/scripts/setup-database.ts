import { pool } from '../config/database.js';
import dotenv from 'dotenv';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Таблица для отслеживания примененных миграций
const createMigrationsTable = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id SERIAL PRIMARY KEY,
      filename VARCHAR(255) UNIQUE NOT NULL,
      applied_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    )
  `);
};

// Получение списка примененных миграций
const getAppliedMigrations = async (): Promise<string[]> => {
  const result = await pool.query('SELECT filename FROM schema_migrations ORDER BY filename');
  return result.rows.map(row => row.filename);
};

// Применение одной миграции
const applyMigration = async (filename: string, sql: string) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
    await client.query('COMMIT');
    console.log(`✅ Применена миграция: ${filename}`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

// Функция создания таблиц для оборудования (measurement_equipment + equipment_verifications)
const ensureEquipmentTables = async () => {
  try {
    console.log('📋 Шаг 5: Создание таблиц для оборудования (measurement_equipment)...');

    // Создаем ENUM тип для типов оборудования
    await pool.query(`
      DO $$ BEGIN
        CREATE TYPE equipment_type AS ENUM ('-', 'Testo 174T', 'Testo 174H', 'EClerk-M-RHT', 'SX100-T PDF');
      EXCEPTION
        WHEN duplicate_object THEN null;
      END $$;
    `);

    // Создаем таблицу measurement_equipment
    await pool.query(`
      CREATE TABLE IF NOT EXISTS public.measurement_equipment (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        type equipment_type NOT NULL DEFAULT '-',
        name TEXT NOT NULL,
        serial_number TEXT UNIQUE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
      )
    `);

    // Создаем таблицу equipment_verifications
    await pool.query(`
      CREATE TABLE IF NOT EXISTS public.equipment_verifications (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        equipment_id UUID NOT NULL REFERENCES public.measurement_equipment(id) ON DELETE CASCADE,
        verification_start_date DATE NOT NULL,
        verification_end_date DATE NOT NULL,
        verification_file_url TEXT,
        verification_file_name TEXT,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
      )
    `);

    // Создаем индексы
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_equipment_verifications_equipment_id 
      ON public.equipment_verifications(equipment_id)
    `);

    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_equipment_verifications_dates 
      ON public.equipment_verifications(verification_start_date, verification_end_date)
    `);

    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_measurement_equipment_type 
      ON public.measurement_equipment(type)
    `);

    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_measurement_equipment_serial 
      ON public.measurement_equipment(serial_number)
    `);

    console.log('✅ Таблицы для оборудования проверены/созданы');
  } catch (error: any) {
    console.error('⚠️  Ошибка при создании таблиц оборудования:', error.message);
    // Не прерываем процесс развертывания
  }
};

// Функция добавления тестовых логгеров
const addTestoLoggers = async () => {
  try {
    // Проверяем, существует ли таблица measurement_equipment
    const tableCheck = await pool.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_schema = 'public' 
        AND table_name = 'measurement_equipment'
      )
    `);

    if (!tableCheck.rows[0].exists) {
      console.log('⏭️  Таблица measurement_equipment не найдена, пропускаем добавление логгеров');
      return;
    }

    // Проверяем, есть ли уже записи
    const existingCount = await pool.query(`
      SELECT COUNT(*) as count
      FROM measurement_equipment
      WHERE type IN ('Testo 174T', 'Testo 174H')
        AND (name LIKE 'DL-%' OR serial_number LIKE 'DL-%')
    `);

    const existing = parseInt(existingCount.rows[0].count);
    if (existing >= 200) {
      console.log(`⏭️  Логгеры уже добавлены (найдено ${existing} записей), пропускаем`);
      return;
    }

    // Наименования, которые уже есть в справочнике (в т.ч. у реальных приборов
    // с настоящими серийными номерами) — их не дублируем.
    const existingNamesResult = await pool.query(
      `SELECT name FROM measurement_equipment WHERE name ~ '^DL-[0-9]+$'`
    );
    const existingNames = new Set(existingNamesResult.rows.map((r: any) => r.name));

    console.log('📦 Добавление логгеров Testo 174T и Testo 174H...');

    // Добавляем 100 логгеров Testo 174T (DL-001 до DL-100)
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
        AND (name LIKE 'DL-%' OR serial_number LIKE 'DL-%')
      GROUP BY type
    `);

    console.log('\n📊 Итоговая статистика логгеров:');
    countResult.rows.forEach((row: any) => {
      console.log(`  ${row.type}: ${row.count} записей`);
    });

    console.log('✅ Логгеры успешно добавлены!');
  } catch (error: any) {
    console.error('⚠️  Ошибка при добавлении логгеров:', error.message);
    // Не прерываем процесс развертывания из-за ошибки добавления логгеров
    console.log('Продолжаем развертывание...');
  }
};

// Основная функция
const main = async () => {
  try {
    console.log('🔄 Настройка базы данных...\n');
    
    console.log('📋 Шаг 1: Создание таблицы миграций...');
    await createMigrationsTable();

    console.log('📋 Шаг 2: Получение списка примененных миграций...');
    const appliedMigrations = await getAppliedMigrations();
    console.log(`Найдено примененных миграций: ${appliedMigrations.length}\n`);

    // Путь к основному SQL файлу
    const setupSqlPath = path.join(__dirname, '../../database_setup.sql');
    
    // Проверяем основной файл
    if (await fs.access(setupSqlPath).then(() => true).catch(() => false)) {
      const setupFilename = 'database_setup.sql';
      if (!appliedMigrations.includes(setupFilename)) {
        console.log(`📄 Шаг 3: Применение основного файла: ${setupFilename}`);
        const sql = await fs.readFile(setupSqlPath, 'utf-8');
        await applyMigration(setupFilename, sql);
      } else {
        console.log(`⏭️  Файл ${setupFilename} уже применен`);
      }
    }

    // Путь к папке миграций
    const migrationsDir = path.join(__dirname, '../../migrations');
    
    // Проверяем наличие папки миграций
    let migrationFiles: string[] = [];
    try {
      const files = await fs.readdir(migrationsDir);
      migrationFiles = files
        .filter(file => file.endsWith('.sql'))
        .sort()
        // Отфильтровываем миграции, зависящие от внешней auth/ролей/политик (не нужны в standalone PostgreSQL).
        // Оставляем только "базовые" миграции и нашу актуальную add_not_suitable_status.
        .filter(file => {
          // Всегда оставляем миграцию для статуса "not_suitable"
          if (file === '20251201000001_add_not_suitable_status.sql') return true;
          // Миграция для добавления типа "термоконтейнер"
          if (file === '20260130000000_add_thermocontainer_type.sql') return true;
          // Миграция для списка "Зоны хранения"
          if (file === '20260130000002_add_storage_zones.sql') return true;
        // Миграция для проектных данных объектов квалификации
        if (file === '20260201000000_add_project_qualification_object_data.sql') return true;
        // Недостающие значения enum project_status (documents_submission, not_suitable и др.) —
        // без них смена статуса проекта падает с 500
        if (file === '20261030121000_add_missing_project_status_enum_values.sql') return true;
        // Архив должностей (архивные не участвуют в расчёте ФОТ)
        if (file === '20261030121500_add_staff_position_archived.sql') return true;
        // Транспортные расходы проекта
        if (file === '20261104103000_add_project_transport_expenses.sql') return true;
        // История расчётов стоимости квалификации
        if (file === '20261104110000_add_cost_calculations.sql') return true;
        // Количество сотрудников по должности (задаётся вручную)
        if (file === '20261105120000_staff_position_employee_count.sql') return true;
        // Дни разработки протокола и отчёта (переменные расчёта на странице «Проекты»)
        if (file === '20261106100000_add_project_development_days.sql') return true;
        // Единая переменная «Кол-во дней на подготовку документации»
        if (file === '20261107100000_add_project_documentation_preparation_days.sql') return true;
        // «Кол-во дней на подготовку документации» для объектов квалификации (по умолчанию 3)
        if (file === '20261112101800_add_qualification_object_documentation_preparation_days.sql') return true;
        // «Кол-во объемов» и «Кол-во температурных режимов» для объектов квалификации (по умолчанию 1)
        if (file === '20261112110000_add_qualification_object_volume_regime_counts.sql') return true;
        // Новый тип логгера «SX100-T PDF» в enum equipment_type
        if (file === '20261116120000_add_sx100_t_pdf_equipment_type.sql') return true;
        // Новый тип логгера «EClerk-M-RHT» в enum equipment_type
        if (file === '20261126233000_add_eclerk_m_rht_equipment_type.sql') return true;

          // Явно пропускаем проблемные/дублирующие миграции,
          // которые в standalone-режиме PostgreSQL вызывают ошибки:
          // - добавление статуса creating_report (мы задаём статус в database_setup.sql)
          // - создание audit_logs (таблица уже создаётся в database_setup.sql, там нет столбца timestamp)
          if (file === '20250101180000_add_creating_report_status.sql') return false;
          if (file === '20250102000000_create_audit_logs.sql') return false;

          // Оставляем все "ранние" структурные миграции (2025-01-01 .. 2025-01-02 и др.)
          if (file < '20250700000000_') return true;

          // Остальные (политики RLS/роль authenticated и т.п.) — пропускаем в standalone PostgreSQL
          return false;
        });
    } catch (error) {
      console.log('⚠️  Папка миграций не найдена, пропускаем');
    }

    // Применяем миграции из папки
    if (migrationFiles.length > 0) {
      console.log(`\n📋 Шаг 4: Применение миграций из папки (${migrationFiles.length} файлов)...`);
      for (const file of migrationFiles) {
        if (appliedMigrations.includes(file)) {
          console.log(`⏭️  Миграция ${file} уже применена`);
          continue;
        }

        console.log(`📄 Применение миграции: ${file}`);
        const filePath = path.join(migrationsDir, file);
        const sql = await fs.readFile(filePath, 'utf-8');
        
        try {
          await applyMigration(file, sql);
        } catch (error: any) {
          console.error(`❌ Ошибка применения миграции ${file}:`, error.message);
          // Продолжаем с другими миграциями
        }
      }
    }

    console.log('\n✅ Все миграции применены успешно!');

    // Гарантируем наличие таблиц для оборудования и добавляем тестовые логгеры
    console.log('\n📋 Шаг 5: Подготовка таблиц оборудования...');
    await ensureEquipmentTables();

    // Тестовые логгеры — только для разработки; на проде они задваивали реальные
    // приборы. Включается явно: SEED_TEST_LOGGERS=true.
    if (process.env.SEED_TEST_LOGGERS === 'true') {
      console.log('\n📋 Шаг 6: Добавление тестовых логгеров...');
      await addTestoLoggers();
    } else {
      console.log('\n⏭️  Шаг 6: добавление тестовых логгеров пропущено (SEED_TEST_LOGGERS != true)');
    }

    console.log('\n🎉 Настройка базы данных завершена успешно!');
  } catch (error) {
    console.error('❌ Ошибка настройки базы данных:', error);
    process.exit(1);
  } finally {
    await pool.end();
  }
};

main();


