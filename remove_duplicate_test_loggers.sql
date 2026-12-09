-- Удаление тестовых записей логгеров, у которых серийный номер совпадает
-- с наименованием формата DL-XXX (serial_number = name = DL-XXX).
-- Такие записи создавались автоматическим сидингом тестовых данных и задваивали
-- реальные приборы (у реальных то же имя DL-XXX, но настоящий серийный номер).
-- Связанные поверки (equipment_verifications) удаляются каскадно (ON DELETE CASCADE).

-- Сначала посмотреть, что будет удалено:
-- SELECT id, type, name, serial_number FROM measurement_equipment
-- WHERE type IN ('Testo 174T', 'Testo 174H')
--   AND name ~ '^DL-[0-9]+$'
--   AND serial_number = name
-- ORDER BY name;

BEGIN;

DELETE FROM measurement_equipment
WHERE type IN ('Testo 174T', 'Testo 174H')
  AND name ~ '^DL-[0-9]+$'
  AND serial_number = name;

COMMIT;
