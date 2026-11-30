import { readEClerkArchive, readEClerkDeviceInfo } from './eclerkHid';

export interface EClerkDevice {
  model: string;
  name: string;
  serial: string;
  firmware: string;
  status: number;
  periodSeconds: number;
  channels: number;
  sensorIndex?: number;
}

export interface EClerkMeasurement {
  time: string; // ISO local time прибора, например "2026-11-20T13:20:00"
  temperature: number;
  humidity?: number; // отсутствует у одноканальных логгеров (testo 174T)
}

export interface EClerkReadResult {
  device: EClerkDevice;
  measurements: EClerkMeasurement[];
}

/**
 * Чтение архива с логгера EClerk-M-RHT, подключённого к USB-порту
 * локального компьютера пользователя (WebHID, см. eclerkHid.ts).
 */
class EClerkService {
  async readArchive(): Promise<EClerkReadResult> {
    return readEClerkArchive();
  }

  /** Только данные прибора (модель, имя, серийный номер, прошивка) — без чтения архива. */
  async readDeviceInfo(): Promise<EClerkReadResult> {
    return readEClerkDeviceInfo();
  }
}

export const eclerkService = new EClerkService();

/** Форматирует дату/время как в данных логгеров: «13:20:00 12.11.2026». */
function formatRowTime(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

/** Имя файла выгрузки в стиле существующих файлов данных: EClerk_RHT_<SN>_<YYMMDD>_<HHMM>_S01.csv */
export function buildEClerkFileName(serial: string, startDate: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const yy = String(startDate.getFullYear()).slice(2);
  const stamp = `${yy}${p(startDate.getMonth() + 1)}${p(startDate.getDate())}_${p(startDate.getHours())}${p(startDate.getMinutes())}`;
  const sn = (serial || 'SN').replace(/[^\w-]+/g, '');
  return `EClerk_RHT_${sn}_${stamp}_S01.csv`;
}

/**
 * Формирует CSV-файл выгрузки EClerk-M-RHT.
 * Структура повторяет формат SX100-T: служебный заголовок + строки «HH:MM:SS DD.MM.YYYY;T;RH».
 */
export function buildEClerkCsv(result: EClerkReadResult): string {
  const { device, measurements } = result;
  const lines: string[] = [
    'Тип логгера :; EClerk-M-RHT',
    `Серийный номер :; ${device.serial || 'UNKNOWN'}`,
    `Версия прошивки :; ${device.firmware || ''}`,
    `Имя устройства :; ${device.name || ''}`,
    `Период записи (с) :; ${device.periodSeconds ?? ''}`,
    `Статус прибора :; ${device.status ?? ''}`,
    'Время;Температура (°C);Влажность (%)'
  ];

  for (const m of measurements) {
    const d = new Date(m.time);
    if (isNaN(d.getTime())) continue;
    const humidityPart = m.humidity !== undefined ? `;${m.humidity.toFixed(2)}` : '';
    lines.push(
      `${formatRowTime(d)};${m.temperature.toFixed(2)}${humidityPart}`
    );
  }

  return lines.join('\r\n');
}
