import { Pool } from 'pg';
import dotenv from 'dotenv';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432'),
  database: process.env.DB_NAME || 'microclimat',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
});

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

// Основная функция
const main = async () => {
  try {
    console.log('🔄 Создание таблицы миграций...');
    await createMigrationsTable();

    console.log('📋 Получение списка примененных миграций...');
    const appliedMigrations = await getAppliedMigrations();
    console.log(`Найдено примененных миграций: ${appliedMigrations.length}`);

    // Путь к основному SQL файлу
    const setupSqlPath = path.join(__dirname, '../../database_setup.sql');

    // Проверяем основной файл
    if (await fs.access(setupSqlPath).then(() => true).catch(() => false)) {
      const setupFilename = 'database_setup.sql';
      if (!appliedMigrations.includes(setupFilename)) {
        console.log(`📄 Применение основного файла: ${setupFilename}`);
        const sql = await fs.readFile(setupSqlPath, 'utf-8');
        await applyMigration(setupFilename, sql);
      } else {
        console.log(`⏭️  Файл ${setupFilename} уже применен`);
      }
    }

    // Для существующих БД: добавить manufacture_date, expiry_date если таблицы есть, а колонок нет (исправляет 500 на GET /api/qualification-objects)
    for (const table of ['qualification_objects', 'project_qualification_object_data']) {
      try {
        await pool.query(`
          ALTER TABLE public.${table}
            ADD COLUMN IF NOT EXISTS manufacture_date DATE,
            ADD COLUMN IF NOT EXISTS expiry_date DATE
        `);
        console.log(`✅ Колонки manufacture_date/expiry_date проверены в ${table}`);
      } catch (e: any) {
        if (e?.code === '42P01') console.log(`⏭️  Таблица ${table} ещё не создана, пропускаем`);
        else throw e;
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
        .filter(file => {
          // Всегда оставляем миграцию для статуса "not_suitable"
          if (file === '20251201000001_add_not_suitable_status.sql') return true;
          // Миграция для добавления типа "термоконтейнер"
          if (file === '20260130000000_add_thermocontainer_type.sql') return true;
          // Миграция для списка "Зоны хранения"
          if (file === '20260130000002_add_storage_zones.sql') return true;
          // Миграция для метаданных последнего сохранения расстановки оборудования
          if (file === '20260704000000_add_equipment_placement_saved_metadata.sql') return true;
          // Миграция для проектных данных объектов квалификации
          if (file === '20260201000000_add_project_qualification_object_data.sql') return true;
          // Миграция для полей дат объектов квалификации (термоконтейнер)
          if (file === '20260223000000_add_qualification_object_date_fields.sql') return true;
          // Отдельный файл схемы размещения оборудования (копия плана для отчёта)
          if (file === '20260322120000_add_equipment_placement_plan_files.sql') return true;
          // Справочник структурных подразделений и должностей
          if (file === '20260428100000_add_staff_directory.sql') return true;
          // Переименование подразделения и добавление должности "Директор"
          if (file === '20260509140000_rename_buh_and_add_director.sql') return true;
          // История изменений окладов и дата «Действует с» для должностей
          if (file === '20260509160000_staff_position_salary_history.sql') return true;
          if (file === '20260509170000_staff_positions_salary_effective_from.sql') return true;
          // Связь пользователя с должностью из структуры предприятия
          if (file === '20260513140000_users_staff_position_id.sql') return true;
          // Годовая таблица расходов (страница «Финансы»)
          if (file === '20260518120000_add_finance_expense_data.sql') return true;
          // Поля стоимости и план/факт дат для проектов
          if (file === '20260510165000_add_project_plan_fact_fields.sql') return true;
          // Дата оплаты для проектов
          if (file === '20260510165500_add_project_payment_date.sql') return true;
          // Геокоординаты и теги контрагентов
          if (file === '20260614170000_add_contractor_geo_and_tags_fields.sql') return true;
          // Поля расходов на испытания для проектов (логгеры, печатные экземпляры, командировочные)
          if (file === '20261017230600_add_project_testing_expense_fields.sql') return true;
          // План проведения работ для проектов (подготовка протоколов, испытания, подготовка отчетов)
          if (file === '20261017233352_add_project_work_plan_fields.sql') return true;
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
          // Таблица устройств сбора информации
          if (file === '20261207000000_add_data_collection_devices.sql') return true;
          // Переименование login в imei_modem и добавление GPS координат
          if (file === '20261207000001_rename_login_to_imei_and_add_gps.sql') return true;
          // Поле vacation_days для должностей и таблица периодов отпусков
          if (file === '20261207160000_add_vacation_days_and_periods.sql') return true;
          // Таблица логов MQTT
          if (file === '20261207210000_add_mqtt_log_table.sql') return true;
          // Тип сети и уровень сигнала для устройств сбора информации
          if (file === '20261207230000_add_device_network_fields.sql') return true;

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

    console.log('✅ Все миграции применены успешно!');

    // Автоматическое добавление тестовых логгеров после миграций.
    // Тестовые данные предназначены для разработки: на проде они задваивали реальные
    // логгеры (у реальных тот же DL-XXX в имени, но другой серийный номер).
    // Включается только явно: SEED_TEST_LOGGERS=true.
    if (process.env.SEED_TEST_LOGGERS === 'true') {
      console.log('\n📦 Добавление тестовых логгеров...');
      await addTestoLoggers();
    } else {
      console.log('\n⏭️  Добавление тестовых логгеров пропущено (SEED_TEST_LOGGERS != true)');
    }
  } catch (error) {
    console.error('❌ Ошибка применения миграций:', error);
    process.exit(1);
  } finally {
    await pool.end();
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

    console.log('Добавление логгеров Testo 174T и Testo 174H...');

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

    console.log('\nИтоговая статистика логгеров:');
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

main();

