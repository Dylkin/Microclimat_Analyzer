import type { EClerkDevice, EClerkMeasurement, EClerkReadResult } from './eclerkService';

/**
 * Чтение логгеров EClerk-M (НПК «Рэлсиб») по USB HID напрямую из браузера
 * пользователя через WebHID API (Chrome/Edge). Порт протокола из Java-класса
 * EClerkReader (eclerk-reader/src/main/java/EClerkReader.java).
 *
 * Требования:
 * - браузер с поддержкой WebHID (Chrome, Edge, Opera);
 * - страница открыта по localhost или HTTPS;
 * - вызов должен происходить по жесту пользователя (клик), иначе requestDevice заблокирован.
 */

// ------------------------------------------------------------------ HID
const VID = 0x04d8; // Microchip (стек Рэлсиб)
const PIDS = [0x003f, 0x0204];
const CHUNK = 56; // макс. байт данных за запрос
const FLASH_SIZE = 0x100000; // 1 МБ кольцевой буфер

// ------------------------------------------------------------- Команды
const GET_STATUS = 0x0b;
const GET_DEVICE_TYPE = 0x11;
const GET_FIRMWARE = 0x12;
const GET_SERIAL_NUMBER = 0x13;
const GET_CONFIG = 0x15;
const GET_MFT = 0x19;
const GET_DATA = 0x1b;

/** В Windows в запросах с параметрами после кода команды стоит байт 0x00. */
const PAD0 = /windows/i.test(navigator.userAgent);

/** Минимальные типы WebHID (в стандартный lib.dom не входят). */
interface HidDeviceLike {
  readonly vendorId: number;
  readonly productId: number;
  readonly opened: boolean;
  open(): Promise<void>;
  close(): Promise<void>;
  sendReport(reportId: number, data: Uint8Array): Promise<void>;
  addEventListener(type: 'inputreport', listener: (event: { reportId: number; data: DataView }) => void): void;
}

interface HidLike {
  getDevices(): Promise<HidDeviceLike[]>;
  requestDevice(options: {
    filters: Array<{ vendorId?: number; productId?: number; usagePage?: number; usage?: number }>;
  }): Promise<HidDeviceLike[]>;
}

function hidApi(): HidLike {
  const api = (navigator as unknown as { hid?: HidLike }).hid;
  if (!api) {
    throw new Error('WebHID не поддерживается этим браузером. Используйте Chrome или Edge.');
  }
  return api;
}

const hex = (v: number) => '0x' + v.toString(16).toUpperCase().padStart(2, '0');

const isEClerkDevice = (d: HidDeviceLike) => d.vendorId === VID && PIDS.includes(d.productId);

/** ID выходных отчётов коллекций устройства (из дескриптора HID). */
function outputReportIds(device: HidDeviceLike): Set<number> {
  const ids = new Set<number>();
  for (const col of hidCollections(device)) {
    for (const rep of col.outputReports ?? []) {
      ids.add(rep.reportId ?? 0);
    }
  }
  return ids;
}

interface HidCollectionLike {
  usagePage?: number;
  usage?: number;
  inputReports?: Array<{ reportId?: number }>;
  outputReports?: Array<{ reportId?: number }>;
  featureReports?: Array<{ reportId?: number }>;
}

function hidCollections(device: HidDeviceLike): HidCollectionLike[] {
  return (device as unknown as { collections?: HidCollectionLike[] }).collections ?? [];
}

/** Краткое описание устройства для диагностики ошибок. */
function describeDevice(device: HidDeviceLike): string {
  const name = (device as unknown as { productName?: string }).productName || 'unknown';
  const cols = hidCollections(device).map(c => {
    const ids = (arr?: Array<{ reportId?: number }>) => (arr ?? []).map(r => hex(r.reportId ?? 0)).join('/') || '-';
    return `up=${c.usagePage?.toString(16)}/${c.usage?.toString(16)} in[${ids(c.inputReports)}] out[${ids(c.outputReports)}] feat[${ids(c.featureReports)}]`;
  });
  return `${name} (VID ${hex(device.vendorId)}, PID ${hex(device.productId)}): ${cols.join('; ') || 'коллекции недоступны'}`;
}

/**
 * Подключение к прибору EClerk-M. Устройство может expose несколько HID-коллекций;
 * открываем ту, чьи выходные отчёты содержат коды наших команд, и проверяем
 * связь чтением статуса. Перебираем кандидатов, пока один не ответит.
 */
async function withEClerkTransport<T>(fn: (transport: HidTransport) => Promise<T>): Promise<T> {
  const hid = hidApi();

  // Ранее авторизованные устройства (без повторного диалога выбора)
  let candidates = (await hid.getDevices()).filter(isEClerkDevice);

  if (candidates.length === 0) {
    const picked = await hid.requestDevice({
      filters: PIDS.map(pid => ({ vendorId: VID, productId: pid }))
    });
    candidates = picked.filter(isEClerkDevice);
    if (candidates.length === 0) {
      throw new Error('Прибор не выбран');
    }
  }

  // Сначала пробуем устройства, у которых в дескрипторе есть выходные отчёты с кодами команд
  candidates = [...candidates].sort((a, b) => {
    const score = (d: HidDeviceLike) => {
      const ids = outputReportIds(d);
      return (ids.has(GET_DEVICE_TYPE) || ids.has(GET_STATUS) ? 0 : 1);
    };
    return score(a) - score(b);
  });

  let lastError: Error | null = null;
  for (const device of candidates) {
    try {
      if (!device.opened) {
        await device.open();
      }
      const transport = new HidTransport(device);
      // Проба: чтение статуса. Если коллекция не та (нет таких выходных отчётов) —
      // sendReport бросит «Failed to write the report», пробуем следующего кандидата.
      await transport.request(GET_STATUS);
      try {
        return await fn(transport);
      } finally {
        await device.close().catch(() => undefined);
      }
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
      await device.close().catch(() => undefined);
    }
  }

  if (lastError) {
    const details = candidates.map(describeDevice).join(' | ');
    throw new Error(
      `${lastError.message} Проверьте, что прибор не занят другой программой (EClerk 2.0 и т.п.). Устройство: ${details}`
    );
  }
  throw new Error('Прибор EClerk не найден (VID 0x04D8, PID 0x003F/0x0204)');
}

/** Очередь входящих HID-отчётов для запрос-ответного обмена. */
class HidTransport {
  private queue: DataView[] = [];
  private waiter: ((report: DataView) => void) | null = null;
  /** Очередь запросов: обмен строго последовательный, один запрос — один ответ. */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private device: HidDeviceLike) {
    device.addEventListener('inputreport', (event) => {
      if (this.waiter) {
        const w = this.waiter;
        this.waiter = null;
        w(event.data);
      } else {
        this.queue.push(event.data);
      }
    });
  }

  /** Выполнить задачу в общей очереди запросов к устройству. */
  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    const result = this.chain.then(task, task);
    this.chain = result.catch(() => undefined);
    return result;
  }

  private nextReport(timeoutMs: number): Promise<DataView | null> {
    const buffered = this.queue.shift();
    if (buffered) return Promise.resolve(buffered);
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        if (this.waiter) {
          this.waiter = null;
          resolve(null);
        }
      }, timeoutMs);
      this.waiter = (report) => {
        clearTimeout(timer);
        resolve(report);
      };
    });
  }

  /** Способ отправки: «auto» — определить по результату первой отправки. */
  private framing: 'auto' | 'numbered' | 'unnumbered' = 'auto';

  /**
   * Отправить отчёт. Два варианта фрейминга (дескрипторы приборов отличаются):
   *  - нумерованный: sendReport(cmd, [cmd, …]) → на проводе [cmd, cmd, …];
   *  - ненумерованный: sendReport(0, [cmd, …]) → Chrome подставит первым байтом
   *    0x00 (placeholder Windows), на проводе [00, cmd, …]. Прибор всегда пропускает
   *    первый байт отчёта, поэтому дублировать cmd не нужно.
   * Первый вариант — как hid4java; если браузер отклоняет («Failed to write the report»),
   * пробуем ненумерованный и запоминаем выбор.
   */
  private async sendFrame(cmd: number, frame: Uint8Array): Promise<void> {
    if (this.framing === 'unnumbered') {
      await this.device.sendReport(0, frame);
      return;
    }
    try {
      await this.device.sendReport(cmd, frame);
      this.framing = 'numbered';
    } catch (e) {
      if (this.framing !== 'auto') throw e;
      await this.device.sendReport(0, frame);
      this.framing = 'unnumbered';
    }
  }

  /**
   * Запрос-ответ. Возвращает нормализованный ответ [cmd, 0x40, N, данные…].
   * Ответы с чужим кодом команды пропускаются (до attempts раз), эхо
   * отправленного отчёта (байт [1] равен cmd, а не 0x40) игнорируется.
   * Запросы выполняются строго последовательно.
   */
  request(cmd: number, args: number[] = []): Promise<DataView> {
    return this.exclusive(() => this.requestImpl(cmd, args));
  }

  private async requestImpl(cmd: number, args: number[]): Promise<DataView> {
    const frame = new Uint8Array(1 + (args.length > 0 && PAD0 ? 1 : 0) + args.length);
    frame[0] = cmd;
    let p = 1;
    if (args.length > 0 && PAD0) frame[p++] = 0;
    for (const a of args) frame[p++] = a & 0xff;

    await this.sendFrame(cmd, frame);

    const attempts = 25;
    const seen: string[] = [];
    for (let i = 0; i < attempts; i++) {
      const r = await this.nextReport(200);
      if (!r || r.byteLength === 0) continue;
      // Варианты фрейминга ответа: [cmd, 0x40, N, …] либо [0x00, cmd, 0x40, N, …]
      let normalized: DataView | null = null;
      if (r.getUint8(0) === cmd) {
        normalized = r;
      } else if (r.byteLength > 1 && r.getUint8(0) === 0 && r.getUint8(1) === cmd) {
        normalized = new DataView(r.buffer, r.byteOffset + 1, r.byteLength - 1);
      }
      if (!normalized) {
        if (seen.length < 5) seen.push(bytesToHex(r));
        continue;
      }
      // Настоящий ответ всегда [cmd, 0x40, N, …]. Совпадение [1] с cmd — эхо
      // нашего же отчёта (прошивка возвращает отправленный фрейм) — пропускаем.
      if (normalized.byteLength < 2 || normalized.getUint8(1) !== 0x40) {
        if (seen.length < 5) seen.push(bytesToHex(r));
        continue;
      }
      return normalized;
    }
    const detail = seen.length ? ` Получено: ${seen.join(', ')}` : '';
    throw new Error(`Нет ответа на команду ${hex(cmd)}.${detail}`);
  }
}

function bytesToHex(v: DataView): string {
  const parts: string[] = [];
  for (let i = 0; i < v.byteLength; i++) parts.push(v.getUint8(i).toString(16).padStart(2, '0'));
  return parts.join(' ');
}

/** Блочное чтение (GET_MFT / GET_CONFIG): кусками до CHUNK байт. */
async function readBlock(transport: HidTransport, cmd: number, offset: number, total: number): Promise<Uint8Array> {
  const out = new Uint8Array(total);
  let written = 0;
  while (written < total) {
    const off = offset + written;
    const n = Math.min(CHUNK, total - written);
    const r = await transport.request(cmd, [off & 0xff, n]);
    const cnt = r.getUint8(2);
    if (cnt < 1 || cnt > n || r.byteLength < 3 + cnt) {
      throw new Error(`cmd ${hex(cmd)} @${off}: ожидалось ${n} байт, пришло ${cnt}`);
    }
    for (let i = 0; i < cnt; i++) out[written + i] = r.getUint8(3 + i);
    written += cnt;
  }
  return out;
}

// ------------------------------------------------------------ Идентификация

interface DeviceTypeInfo {
  typeCode: number; // 1=T, 2=RHT, 3=2Pt, 4=K, 5=MA, 6=P, 7=2MV, 8=WS, 9=RHTP
  subtype: number;
  sensorIndex: number; // subtype >> 4: 2=SHT1x, 6=SHT21
  channels: number;
  exid: number;
}

function modelOf(typeCode: number): string {
  switch (typeCode) {
    case 1: return 'EClerk-M-T';
    case 2: return 'EClerk-M-RHT';
    case 3: return 'EClerk-M-2Pt';
    case 4: return 'EClerk-M-K';
    case 5: return 'EClerk-M-MA';
    case 6: return 'EClerk-M-P(T)';
    case 7: return 'EClerk-M-2MV';
    case 8: return 'EClerk-M-WS';
    case 9: return 'EClerk-M-RHTP';
    default: return `unknown(${typeCode})`;
  }
}

function channelsOf(typeCode: number): number {
  switch (typeCode) {
    case 1: case 4: case 5: return 1;
    case 9: return 4;
    default: return 2;
  }
}

async function readDeviceType(transport: HidTransport): Promise<DeviceTypeInfo> {
  const r = await transport.request(GET_DEVICE_TYPE);
  const subtype = r.getUint8(3);
  return {
    typeCode: r.getUint8(2),
    subtype,
    sensorIndex: subtype >> 4,
    channels: channelsOf(r.getUint8(2)),
    exid: (subtype & 0x08) !== 0 ? r.getUint8(4) | (r.getUint8(5) << 8) : 0
  };
}

/** Серийный номер: прибор отдаёт ASCII-представление hex ("89FB" = 35323). */
async function readSerialNumber(transport: HidTransport): Promise<string> {
  const r = await transport.request(GET_SERIAL_NUMBER);
  const raw = String.fromCharCode(r.getUint8(2), r.getUint8(4), r.getUint8(6), r.getUint8(8)).trim();
  if (/^[0-9A-Fa-f]{4}$/.test(raw)) {
    return String(parseInt(raw, 16));
  }
  return raw;
}

async function readFirmware(transport: HidTransport): Promise<string> {
  const r = await transport.request(GET_FIRMWARE);
  let end = 2;
  while (end < 6 && r.getUint8(end) !== 0) end++;
  let s = '';
  for (let i = 2; i < end; i++) s += String.fromCharCode(r.getUint8(i));
  return s;
}

async function readStatus(transport: HidTransport): Promise<number> {
  const r = await transport.request(GET_STATUS);
  return r.getUint8(2);
}

interface EClerkConfig {
  periodSeconds: number;
  name: string;
}

/** Блок конфигурации прибора: период записи и имя устройства (cp1251). */
async function readConfig(transport: HidTransport): Promise<EClerkConfig> {
  const size = (await readBlock(transport, GET_CONFIG, 0, 1))[0];
  const b = await readBlock(transport, GET_CONFIG, 0, size);
  const bb = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const periodSeconds = bb.getUint16(5, true);
  const nameBytes = b.slice(25, 45);
  const name = new TextDecoder('windows-1251').decode(nameBytes).split('\0')[0];
  return { periodSeconds, name };
}

// ----------------------------------------------------------- Архив (MFT)

interface EClerkSession {
  start: number; // epoch-секунды начала записи
  ranges: Array<[number, number]>; // [first, last) в адресах flash
  measures: number;
}

const floorMod = (a: number, n: number) => ((a % n) + n) % n;

/** Каталог сессий записи. */
async function readSessions(transport: HidTransport, channels: number): Promise<EClerkSession[]> {
  const head = await readBlock(transport, GET_MFT, 0, 2);
  const total = head[0];
  const raw = total > 2 ? await readBlock(transport, GET_MFT, 0, total) : head;
  const count = raw[1];
  const bb = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const out: EClerkSession[] = [];
  for (let i = 0; i < count && 2 + (i + 1) * 12 <= raw.length; i++) {
    const begin = bb.getInt32(2 + i * 12, true);
    const end = bb.getInt32(6 + i * 12, true);
    const start = bb.getUint32(10 + i * 12, true);

    const b = floorMod(begin, FLASH_SIZE);
    const e = floorMod(end + 1, FLASH_SIZE); // end включительно
    const ranges: Array<[number, number]> = b < e ? [[b, e]] : [[b, FLASH_SIZE], [0, e]];
    let bytesTotal = 0;
    for (const [rb, re] of ranges) bytesTotal += re - rb;
    const measures = Math.floor(bytesTotal / (2 * channels));
    if (measures > 0) out.push({ start, ranges, measures });
  }
  return out;
}

/**
 * raw u16 → (T °C, RH %).
 * sensorIdx: 6 = SHT21/Si7021/HTU21; остальные — SHT10/SHT11/SHT15.
 */
function decodeRht(tRaw: number, rhRaw: number, sensorIdx: number): [number, number] {
  let t: number;
  let rh: number;
  if (sensorIdx === 6) {
    t = (175.72 * tRaw) / 65536.0 - 46.85;
    rh = (125.0 * rhRaw) / 65536.0 - 6.0;
  } else {
    t = -40.1 + 0.01 * tRaw;
    rh = -2.0468 + 0.0367 * rhRaw - 1.5955e-6 * rhRaw * rhRaw + (t - 25.0) * (0.01 + 0.00008 * rhRaw);
  }
  return [t, Math.min(99.9, Math.max(0.1, rh))];
}

/**
 * Время прибора — локальное «настенное», записанное как epoch-секунды.
 * Возвращаем строку без суффикса Z: компоненты UTC совпадают с часами/минутами
 * прибора, а последующий new Date(str) трактует их как локальное время.
 */
function wallTime(deviceEpochSeconds: number): string {
  const d = new Date(deviceEpochSeconds * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

/** Прочитать измерения одной сессии. */
async function readSession(
  transport: HidTransport,
  session: EClerkSession,
  periodSeconds: number,
  channels: number,
  sensorIdx: number
): Promise<EClerkMeasurement[]> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (const [begin, end] of session.ranges) {
    let addr = begin;
    while (addr < end) {
      const n = Math.min(CHUNK, end - addr);
      const arg = new Uint8Array(5);
      new DataView(arg.buffer).setUint32(0, addr, true);
      arg[4] = n;
      const r = await transport.request(GET_DATA, Array.from(arg));
      const cnt = r.getUint8(2);
      if (cnt !== n) {
        throw new Error(`GET_DATA @${addr}: ожидалось ${n}, пришло ${cnt}`);
      }
      const chunk = new Uint8Array(cnt);
      for (let i = 0; i < cnt; i++) chunk[i] = r.getUint8(3 + i);
      chunks.push(chunk);
      total += cnt;
      addr += n;
    }
  }

  const raw = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    raw.set(c, offset);
    offset += c.length;
  }
  const bb = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);

  const out: EClerkMeasurement[] = [];
  for (let i = 0; i < session.measures; i++) {
    const tRaw = bb.getUint16(i * 2 * channels, true);
    const rhRaw = channels > 1 ? bb.getUint16(i * 2 * channels + 2, true) : 0;
    const [temperature, humidity] = decodeRht(tRaw, rhRaw, sensorIdx);
    out.push({
      time: wallTime(session.start + i * periodSeconds),
      temperature: Math.round(temperature * 100) / 100,
      humidity: Math.round(humidity * 100) / 100
    });
  }
  return out;
}

// ------------------------------------------------------------ Публичный API

/** Только данные прибора (модель, имя, серийный номер, прошивка) — без чтения архива. */
export async function readEClerkDeviceInfo(): Promise<EClerkReadResult> {
  return withEClerkTransport(async (transport) => {
    const [type, config, serial, firmware, status] = await Promise.all([
      readDeviceType(transport),
      readConfig(transport),
      readSerialNumber(transport),
      readFirmware(transport),
      readStatus(transport)
    ]);
    const info: EClerkDevice = {
      model: modelOf(type.typeCode),
      name: config.name,
      serial,
      firmware,
      status,
      periodSeconds: config.periodSeconds,
      channels: type.channels,
      sensorIndex: type.sensorIndex
    };
    return { device: info, measurements: [] };
  });
}

/** Прочитать весь архив измерений (все сессии подряд). */
export async function readEClerkArchive(): Promise<EClerkReadResult> {
  return withEClerkTransport(async (transport) => {
    const [type, config, serial, firmware, status] = await Promise.all([
      readDeviceType(transport),
      readConfig(transport),
      readSerialNumber(transport),
      readFirmware(transport),
      readStatus(transport)
    ]);
    const info: EClerkDevice = {
      model: modelOf(type.typeCode),
      name: config.name,
      serial,
      firmware,
      status,
      periodSeconds: config.periodSeconds,
      channels: type.channels,
      sensorIndex: type.sensorIndex
    };

    const sessions = await readSessions(transport, type.channels);
    const measurements: EClerkMeasurement[] = [];
    for (const session of sessions) {
      measurements.push(...await readSession(transport, session, config.periodSeconds, type.channels, type.sensorIndex));
    }
    return { device: info, measurements };
  });
}
