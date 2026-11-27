import { MeasurementRecord, ParsedFileData } from '../types/FileData';

/**
 * Парсер для CSV-файлов выгрузки логгеров EClerk-M-RHT (чтение по USB).
 *
 * Формат файла (формируется сервисом eclerkService, кодировка UTF-8):
 * - служебный заголовок с параметрами устройства («Тип логгера», «Серийный номер»,
 *   «Версия прошивки», «Имя устройства», «Период записи (с)», «Статус прибора»);
 * - строка заголовка колонок «Время;Температура (°C);Влажность (%)»;
 * - секция данных со строками вида «13:20:00 12.11.2026;24.90;45.20»
 *   (дата/время;температура;влажность, разделитель «;»).
 *
 * Пример имени файла: EClerk_RHT_ABC1_261126_1520_S01.csv
 */
export class EClerkCsvParser {
  /** Допустимые диапазоны для валидации записей */
  private static readonly TEMPERATURE_MIN = -100;
  private static readonly TEMPERATURE_MAX = 100;

  /** Распознаёт CSV-файл выгрузки EClerk (маркер «Тип логгера … EClerk-M-RHT»). */
  static isEClerkFile(text: string): boolean {
    return /Тип логгера/i.test(text) && /EClerk-M-RHT/.test(text);
  }

  async parseFile(file: File): Promise<ParsedFileData> {
    console.log('EClerkCsvParser: Начинаем анализ CSV файла:', file.name);

    const buffer = await this.readFileBuffer(file);
    const text = new TextDecoder('utf-8').decode(buffer);

    if (!EClerkCsvParser.isEClerkFile(text)) {
      throw new Error('CSV-файл не является файлом выгрузки логгера EClerk-M-RHT');
    }

    const deviceMetadata = this.parseDeviceMetadata(text);
    const measurements = this.parseMeasurements(text);

    if (measurements.length === 0) {
      throw new Error('В файле не найдены записи измерений EClerk-M-RHT');
    }

    const startDate = measurements[0].timestamp;
    const endDate = measurements[measurements.length - 1].timestamp;

    const parsedData: ParsedFileData = {
      fileName: file.name,
      deviceMetadata,
      measurements,
      startDate,
      endDate,
      recordCount: measurements.length,
      parsingStatus: 'completed',
      errorMessage: undefined
    };

    console.log('EClerkCsvParser: Парсинг завершен:', {
      fileName: parsedData.fileName,
      deviceModel: deviceMetadata.deviceModel,
      serialNumber: deviceMetadata.serialNumber,
      recordCount: parsedData.recordCount,
      startDate: parsedData.startDate,
      endDate: parsedData.endDate
    });

    return parsedData;
  }

  private readFileBuffer(file: File): Promise<ArrayBuffer> {
    if (typeof file.arrayBuffer === 'function') {
      return file.arrayBuffer();
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error ?? new Error('Ошибка чтения файла'));
      reader.readAsArrayBuffer(file);
    });
  }

  /** Читает параметры устройства из служебного заголовка. */
  private parseDeviceMetadata(text: string): ParsedFileData['deviceMetadata'] {
    const modelMatch = text.match(/Тип логгера\s*:\s*;\s*([^\r\n;]+)/i);
    const serialMatch = text.match(/Серийный номер\s*:\s*;\s*(\S+)/i);
    const firmwareMatch = text.match(/Версия прошивки\s*:\s*;\s*(\S+)/i);

    return {
      deviceType: 0,
      serialNumber: serialMatch ? serialMatch[1].trim() : 'UNKNOWN',
      deviceModel: modelMatch ? modelMatch[1].trim() : 'EClerk-M-RHT',
      firmwareVersion: firmwareMatch ? firmwareMatch[1].trim() : undefined
    };
  }

  /**
   * Парсит строки измерений вида «13:20:00 12.11.2026;24.90;45.20».
   * Влажность опциональна (вторая колонка); вне диапазона — запись невалидна.
   */
  private parseMeasurements(text: string): MeasurementRecord[] {
    const measurements: MeasurementRecord[] = [];
    const rowRegex = /^\s*(\d{1,2}):(\d{2}):(\d{2})\s+(\d{1,2})\.(\d{1,2})\.(\d{4})\s*;\s*(-?\d+(?:[.,]\d+)?)\s*(?:;\s*(\d+(?:[.,]\d+)?)\s*)?$/;

    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      const match = line.match(rowRegex);
      if (!match) continue;

      const [, hh, mm, ss, dd, mo, yy, rawTemp, rawHum] = match;
      // Локальное время логгера: «13:20:00 12.11.2026» → 12.11.2026 13:20:00
      const timestamp = new Date(Number(yy), Number(mo) - 1, Number(dd), Number(hh), Number(mm), Number(ss));
      if (isNaN(timestamp.getTime())) continue;

      const temperature = Number(rawTemp.replace(',', '.'));
      const isTempValid =
        Number.isFinite(temperature) &&
        temperature >= EClerkCsvParser.TEMPERATURE_MIN &&
        temperature <= EClerkCsvParser.TEMPERATURE_MAX;

      let humidity: number | undefined;
      let isHumValid = true;
      if (rawHum !== undefined) {
        humidity = Number(rawHum.replace(',', '.'));
        isHumValid = Number.isFinite(humidity) && humidity >= 0 && humidity <= 100;
      }

      const isValid = isTempValid && isHumValid;
      const validationErrors: string[] = [];
      if (!isTempValid) validationErrors.push(`Температура вне допустимого диапазона: ${rawTemp}`);
      if (!isHumValid) validationErrors.push(`Влажность вне допустимого диапазона: ${rawHum}`);

      measurements.push({
        timestamp,
        temperature: isTempValid ? temperature : NaN,
        humidity: isHumValid ? humidity : undefined,
        isValid,
        validationErrors: isValid ? undefined : validationErrors
      });
    }

    return measurements;
  }
}
