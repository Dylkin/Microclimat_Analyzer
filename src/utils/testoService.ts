import type { EClerkReadResult } from './eclerkService';
import { readTestoArchive, readTestoDeviceInfo, dumpTestoDiagnostics, TESTO_MODES } from './testoSerial';

/**
 * Чтение логгеров testo 174T / 174H, подключённых к USB-порту
 * локального компьютера пользователя (Web Serial, см. testoSerial.ts).
 */
class TestoService {
  async readArchive(): Promise<EClerkReadResult> {
    return readTestoArchive();
  }

  /** Только данные прибора (модель, имя, серийный номер, прошивка) — без чтения архива. */
  async readDeviceInfo(): Promise<EClerkReadResult> {
    return readTestoDeviceInfo();
  }

  /** Диагностика: сырые области памяти прибора в hex (для сопоставления с ComSoft). */
  async dumpDiagnostics(): Promise<string> {
    return dumpTestoDiagnostics();
  }
}

export const testoService = new TestoService();

/** Форматирует дату/время как в данных логгеров: «13:20:00 12.11.2026». */
function formatRowTime(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

/** Имя файла выгрузки: Testo_174H_<SN>_<YYMMDD>_<HHMM>_S01.csv */
export function buildTestoFileName(model: string, serial: string, startDate: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const yy = String(startDate.getFullYear()).slice(2);
  const stamp = `${yy}${p(startDate.getMonth() + 1)}${p(startDate.getDate())}_${p(startDate.getHours())}${p(startDate.getMinutes())}`;
  const sn = (serial || 'SN').replace(/[^\w-]+/g, '');
  const mdl = (model || '174').replace(/[^\w-]+/g, '');
  return `Testo_${mdl}_${sn}_${stamp}_S01.csv`;
}

/**
 * Формирует CSV-файл выгрузки testo 174.
 * Структура повторяет формат EClerk: служебный заголовок + строки «HH:MM:SS DD.MM.YYYY;T[;RH]».
 */
export function buildTestoCsv(result: EClerkReadResult): string {
  const { device, measurements } = result;
  const hasHumidity = measurements.some(m => m.humidity !== undefined);
  const lines: string[] = [
    `Тип логгера :; ${device.model}`,
    `Серийный номер :; ${device.serial || 'UNKNOWN'}`,
    `Версия прошивки :; ${device.firmware || ''}`,
    `Имя устройства :; ${device.name || ''}`,
    `Период записи (мин) :; ${device.periodSeconds ? device.periodSeconds / 60 : ''}`,
    `Режим прибора :; ${TESTO_MODES[device.status] ?? device.status}`,
    hasHumidity ? 'Время;Температура (°C);Влажность (%)' : 'Время;Температура (°C)'
  ];

  for (const m of measurements) {
    const d = new Date(m.time);
    if (isNaN(d.getTime())) continue;
    const humidityPart = hasHumidity && m.humidity !== undefined ? `;${m.humidity.toFixed(2)}` : '';
    lines.push(`${formatRowTime(d)};${m.temperature.toFixed(2)}${humidityPart}`);
  }

  return lines.join('\r\n');
}
