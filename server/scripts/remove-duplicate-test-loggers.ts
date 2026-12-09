import { pool } from '../config/database.js';
import dotenv from 'dotenv';

dotenv.config();

/**
 * Удаляет тестовые записи логгеров, у которых серийный номер совпадает
 * с наименованием формата DL-XXX.
 *
 * Такие записи создавались автоматически при развертывании (сидинг тестовых
 * логгеров в apply-migrations.ts / setup-database.ts) и задваивали реальные
 * приборы: у реальных логгеров то же наименование DL-XXX, но настоящий
 * серийный номер (напр. 37120821), а у тестовых serial_number = name = DL-XXX.
 *
 * Запуск:
 *   npx tsx server/scripts/remove-duplicate-test-loggers.ts          — dry-run (только показать)
 *   npx tsx server/scripts/remove-duplicate-test-loggers.ts --apply  — удалить
 *   npx tsx server/scripts/remove-duplicate-test-loggers.ts --apply --force
 *     — удалить также записи, к которым привязаны файлы поверки
 *       (equipment_verifications удалятся каскадно).
 */

const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');

async function main() {
  console.log('Поиск тестовых логгеров (serial_number = name = DL-XXX)...\n');

  const candidates = await pool.query(`
    SELECT me.id, me.type, me.name, me.serial_number, me.created_at,
           (SELECT COUNT(*) FROM equipment_verifications ev WHERE ev.equipment_id = me.id)::int AS verifications
    FROM measurement_equipment me
    WHERE me.type IN ('Testo 174T', 'Testo 174H')
      AND me.name ~ '^DL-[0-9]+$'
      AND me.serial_number = me.name
    ORDER BY me.name
  `);

  if (candidates.rows.length === 0) {
    console.log('✅ Тестовых логгеров-дублей не найдено. Ничего удалять не нужно.');
    return;
  }

  const withVerifications = candidates.rows.filter((r: any) => r.verifications > 0);

  console.log(`Найдено записей к удалению: ${candidates.rows.length}`);
  const byType = new Map<string, number>();
  for (const r of candidates.rows) {
    byType.set(r.type, (byType.get(r.type) ?? 0) + 1);
  }
  byType.forEach((count, type) => console.log(`  ${type}: ${count}`));

  console.log('\nПримеры (первые 10):');
  for (const r of candidates.rows.slice(0, 10)) {
    console.log(`  ${r.type} | ${r.name} | SN: ${r.serial_number} | поверок: ${r.verifications}`);
  }

  if (withVerifications.length > 0) {
    console.log(`\n⚠️  У ${withVerifications.length} записей есть файлы поверки (equipment_verifications).`);
    if (!FORCE) {
      console.log('   Они будут ПРОПУЩЕНЫ. Для удаления вместе с поверками добавьте --force.');
    } else {
      console.log('   --force: они будут удалены вместе с файлами поверки (каскадно).');
    }
  }

  if (!APPLY) {
    console.log('\n(dry-run) Ничего не удалено. Для удаления запустите с флагом --apply.');
    return;
  }

  const toDelete = withVerifications.length > 0 && !FORCE
    ? candidates.rows.filter((r: any) => r.verifications === 0)
    : candidates.rows;

  if (toDelete.length === 0) {
    console.log('\nНечего удалять после фильтрации.');
    return;
  }

  const ids = toDelete.map((r: any) => r.id);
  const result = await pool.query(
    'DELETE FROM measurement_equipment WHERE id = ANY($1::uuid[])',
    [ids]
  );

  console.log(`\n✅ Удалено записей: ${result.rowCount}`);
}

main()
  .catch((error) => {
    console.error('❌ Ошибка:', error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
