import type { EClerkDevice, EClerkMeasurement, EClerkReadResult } from './eclerkService';

/**
 * Чтение логгеров testo 174T / 174H по USB прямо из браузера пользователя
 * через Web Serial API (Chrome/Edge). Порт протокола из Java-класса
 * Testo174Reader (папка Testo/), восстановленного из t174dev2009.dll
 * (testo ComSoft Basic 5.0) и проверенного на testo 174H.
 *
 * Транспорт: USB-UART FTDI (VID 0x128D, PID 0x0013), 57600 бод, 8N2.
 * ВАЖНО: браузер видит прибор только как виртуальный COM-порт — в системе
 * должен быть установлен драйвер FTDI с виртуальным COM-портом (VCP).
 * С драйвером FTDIBUS без COM-порта Web Serial прибор не увидит.
 *
 * Кадр запроса : [0xF0] (пробуждение) затем [0xAB, b1, b2, b3, b4, CRC]
 * CRC          : 0xA5 XOR все байты кадра (без самого CRC)
 * Ответ        : эхо-заголовок + данные + CRC; если ответ[1] == запрос[1] + 0x80 — NAK
 */

const VID_TESTO = 0x128d;

const CMD_TEMPERATURE = 0x07;
const CMD_ALL_DATA = 0x09;
const CMD_MODE = 0x0b;
const CMD_VER_FW = 0x0c;

export const TESTO_MODES = ['WAIT', 'RECORD', 'END', 'THERMOMETER', 'RESET', 'LOW_BATTERY'];

/** Минимальные типы Web Serial (в стандартный lib.dom не входят). */
interface SerialPortLike {
  open(options: {
    baudRate: number;
    dataBits?: number;
    stopBits?: number;
    parity?: 'none' | 'even' | 'odd';
    bufferSize?: number;
  }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  getInfo(): { usbVendorId?: number; usbProductId?: number };
}

interface SerialLike {
  getPorts(): Promise<SerialPortLike[]>;
  requestPort(options?: {
    filters?: Array<{ usbVendorId?: number; usbProductId?: number }>;
  }): Promise<SerialPortLike>;
}

function serialApi(): SerialLike {
  const api = (navigator as unknown as { serial?: SerialLike }).serial;
  if (!api) {
    throw new Error('Web Serial не поддерживается этим браузером. Используйте Chrome или Edge.');
  }
  return api;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const crc8 = (data: Uint8Array, len: number): number => {
  let c = 0xa5;
  for (let i = 0; i < len; i++) c ^= data[i];
  return c & 0xff;
};

const be16s = (b: Uint8Array, off: number): number => ((b[off] << 8) | b[off + 1]) << 16 >> 16;

export function parseTestoConfig(c: Uint8Array): TestoConfig {
  return {
    startCondition: c[0] & 0xff,
    intervalMin: ((c[2] & 0xff) << 8) | (c[3] & 0xff),
    nrOfReadings: ((c[4] & 0xff) << 8) | (c[5] & 0xff),
    delayStartTime: ((c[6] & 0xff) << 16) | ((c[7] & 0xff) << 8) | (c[8] & 0xff),
    startYear: (c[9] & 0xff) << 8 | (c[10] & 0xff),
    startMonth: c[11] & 0xff,
    startDay: c[12] & 0xff,
    startHour: c[13] & 0xff,
    startMinute: c[14] & 0xff
  };
}

function getTestoFirstRecordTimestamp(cfg: TestoConfig): number {
  const start = Date.UTC(cfg.startYear, cfg.startMonth - 1, cfg.startDay, cfg.startHour, cfg.startMinute) +
    cfg.delayStartTime * 60000;
  if (!Number.isFinite(start)) {
    throw new Error('Некорректное время старта программы измерений');
  }
  return start;
}

const p2 = (n: number) => String(n).padStart(2, '0');
const formatLocal = (d: Date) =>
  `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;

export function decodeTestoArchive(resp: Uint8Array, cfg: TestoConfig, hasHumidity: boolean): EClerkMeasurement[] {
  const total = resp.length;
  if (crc8(resp, 5) !== (resp[5] & 0xff)) {
    throw new Error('Выгрузка памяти: ошибка CRC заголовка');
  }
  // Проверка CRC блоков данных (как в эталонной реализации)
  for (let i = 0; i < 1000; i++) {
    const blockStart = 6 + i * 38;
    if (crc8(resp.subarray(blockStart, blockStart + 38), 37) !== (resp[blockStart + 37] & 0xff)) {
      throw new Error(`Выгрузка памяти: ошибка CRC блока ${i}`);
    }
  }

  // Число действительных записей: по маркеру конца архива, программе и указателю записи
  const pairsTotal = 8000;
  const configuredCount = Math.min(pairsTotal, Math.max(1, Math.ceil(cfg.nrOfReadings / 2)));
  let count = configuredCount;
  let endMarkerIndex = -1;
  for (let i = 0; i < configuredCount; i++) {
    const base = 6 + Math.floor(i / 8) * 38 + 5 + (i % 8) * 4;
    const rawTemperature = ((resp[base] & 0xff) << 8) | (resp[base + 1] & 0xff);
    if (rawTemperature === 0x8000 || rawTemperature === 0x8010) {
      endMarkerIndex = i;
      count = i;
      break;
    }
  }

  const ptr = ((resp[total - 3] & 0xff) << 8) | (resp[total - 2] & 0xff);
  if (endMarkerIndex < 0 && ptr >= 0x0200 && ptr < 0x0200 + pairsTotal * 4) {
    count = Math.min(count, Math.floor((ptr - 0x0200) / 4));
  }
  console.log('TestoSerial: указатель записи 0x' + ptr.toString(16).toUpperCase() +
    `, записей по указателю: ${Math.floor((ptr - 0x0200) / 4)}, маркер конца: ${endMarkerIndex}, в выгрузке: ${count}`);

  let ts = getTestoFirstRecordTimestamp(cfg);
  const out: EClerkMeasurement[] = [];
  for (let i = 0; i < count; i++) {
    const base = 6 + Math.floor(i / 8) * 38 + 5 + (i % 8) * 4;
    const t = be16s(resp, base) * 0.1;
    const h = be16s(resp, base + 2) * 0.1;
    out.push({
      time: formatLocal(new Date(ts)),
      temperature: Math.round(t * 100) / 100,
      humidity: hasHumidity ? Math.round(Math.min(99.9, Math.max(0, h)) * 100) / 100 : undefined
    });
    ts += cfg.intervalMin * 60000;
  }
  return out;
}

/** Соединение с прибором testo 174 по последовательному порту. */
class Testo174Connection {
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private chunks: Uint8Array[] = [];
  private buffered = 0;
  private pendingRead: Promise<ReadableStreamReadResult<Uint8Array>> | null = null;

  constructor(private port: SerialPortLike) {}

  async open(): Promise<void> {
    // Порт мог остаться открытым после предыдущего чтения — тогда переиспользуем его,
    // а не вызываем open() повторно (иначе InvalidStateError: The port is already open).
    if (this.port.readable && this.port.writable) {
      try {
        this.reader = this.port.readable.getReader();
        this.writer = this.port.writable.getWriter();
      } catch {
        // Потоки заняты прежним соединением — переоткрываем порт
        try { await this.port.close(); } catch { /* уже закрыт */ }
        await this.port.open({ baudRate: 57600, dataBits: 8, stopBits: 2, parity: 'none', bufferSize: 65536 });
        this.reader = this.port.readable!.getReader();
        this.writer = this.port.writable!.getWriter();
      }
    } else {
      await this.port.open({ baudRate: 57600, dataBits: 8, stopBits: 2, parity: 'none', bufferSize: 65536 });
      if (!this.port.readable || !this.port.writable) {
        throw new Error('Порт занят другой программой');
      }
      this.reader = this.port.readable.getReader();
      this.writer = this.port.writable.getWriter();
    }
    // Первая команда после подключения часто уходит в таймаут (пробуждение) — повторяем
    for (let i = 0; i < 5; i++) {
      try {
        await this.getFirmware();
        return;
      } catch {
        await sleep(100);
      }
    }
    throw new Error('Прибор не отвечает после подключения');
  }

  async close(): Promise<void> {
    try {
      this.pendingRead = null;
      this.reader?.releaseLock();
      this.writer?.releaseLock();
      await this.port.close();
    } catch {
      // порт мог быть уже закрыт
    }
  }

  private take(n: number): Uint8Array {
    const out = new Uint8Array(n);
    let w = 0;
    while (w < n) {
      const head = this.chunks[0];
      const need = n - w;
      if (head.length <= need) {
        out.set(head, w);
        w += head.length;
        this.chunks.shift();
      } else {
        out.set(head.subarray(0, need), w);
        this.chunks[0] = head.subarray(need);
        w += need;
      }
    }
    this.buffered -= n;
    return out;
  }

  /** Прочитать ровно n байт с общим таймаутом. */
  private async readExact(n: number, timeoutMs: number): Promise<Uint8Array> {
    if (!this.reader) throw new Error('Порт не открыт');
    const deadline = Date.now() + timeoutMs;
    while (this.buffered < n) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      if (!this.pendingRead) this.pendingRead = this.reader.read();
      const res = await Promise.race([this.pendingRead, sleep(Math.min(remaining, 100)).then(() => null)]);
      if (res) {
        this.pendingRead = null;
        if (res.done) throw new Error('Порт закрыт');
        if (res.value && res.value.length > 0) {
          this.chunks.push(res.value);
          this.buffered += res.value.length;
        }
      }
    }
    if (this.buffered < n) {
      throw new Error(`Таймаут чтения: ${this.buffered}/${n} байт`);
    }
    return this.take(n);
  }

  /**
   * Аналог FT_Purge: сбросить накопленные входные данные, включая уже
   * завершившееся чтение с запоздалыми байтами (иначе они попадут в следующий ответ).
   */
  private async drain(): Promise<void> {
    this.chunks = [];
    this.buffered = 0;
    if (this.pendingRead) {
      const res = await Promise.race([this.pendingRead, sleep(5).then(() => null)]);
      if (res) {
        this.pendingRead = null; // запоздалые байты отброшены вместе с чтением
      }
    }
  }

  private async write(bytes: number[] | Uint8Array): Promise<void> {
    if (!this.writer) throw new Error('Порт не открыт');
    await this.writer.write(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  }

  /** Запрос [F0] + [AB b1 b2 b3 b4 crc], ответ respLen байт с проверкой CRC и NAK. */
  private async transact(b1: number, b2: number, b3: number, b4: number, respLen: number, timeoutMs: number): Promise<Uint8Array> {
    const frame = new Uint8Array([0xab, b1 & 0xff, b2 & 0xff, b3 & 0xff, b4 & 0xff, 0]);
    frame[5] = crc8(frame, 5);
    await this.drain();
    await this.write([0xf0]);
    await this.write(frame);
    const resp = await this.readExact(respLen, timeoutMs);
    if ((resp[1] & 0xff) === ((b1 + 0x80) & 0xff)) {
      throw new Error(`Прибор вернул NAK на команду ${b2.toString(16).padStart(2, '0')}`);
    }
    if (crc8(resp, respLen - 1) !== (resp[respLen - 1] & 0xff)) {
      throw new Error('Ошибка CRC в ответе прибора');
    }
    return resp;
  }

  private command(cmd: number): Promise<Uint8Array> {
    return this.transact(0x01, cmd, 0, 0, 6, 1000);
  }

  /** Чтение памяти прибора кусками по 32 байта. */
  async readMem(cmd: number, addr: number, length: number): Promise<Uint8Array> {
    const out = new Uint8Array(length);
    for (let off = 0; off < length; off += 32) {
      const chunk = Math.min(32, length - off);
      const a = addr + off;
      const resp = await this.transact(cmd, (a >> 8) & 0xff, a & 0xff, chunk, 6 + chunk, 1500);
      out.set(resp.subarray(5, 5 + chunk), off);
    }
    return out;
  }

  // ---------------- информация о приборе ----------------

  async getFirmware(): Promise<number> {
    return (await this.command(CMD_VER_FW))[4] & 0xff;
  }

  async getMode(): Promise<number> {
    return (await this.command(CMD_MODE))[4] & 0xff;
  }

  async getBattery(): Promise<number> {
    const r = await this.command(0x0a);
    return ((r[3] & 0xff) << 8) | (r[4] & 0xff);
  }

  /** Текущая температура, °C (режим термометра). */
  async getTemperature(): Promise<number> {
    const r = await this.command(CMD_TEMPERATURE);
    return be16s(r, 3) * 0.1;
  }

  /** Блок прибора: дата выпуска, серийный номер (байты 4..7 в обратном порядке). */
  private async getInfoBlock(): Promise<Uint8Array> {
    return this.readMem(0x30, 0x0002, 11);
  }

  async getDeviceSerial(): Promise<string> {
    const info = await this.getInfoBlock();
    const serial = (((info[7] & 0xff) << 24) | ((info[6] & 0xff) << 16) | ((info[5] & 0xff) << 8) | (info[4] & 0xff)) >>> 0;
    return String(serial);
  }

  /**
   * Поле блока строк (адрес 0x0100): [2 байта-префикс][строка][00][заполнитель 0xCC].
   * UTF-16LE для названия/каналов, ANSI для типа прибора.
   */
  private static parseField(raw: Uint8Array, off: number, size: number, utf16: boolean): string {
    const start = off + 2;
    let end = off + size;
    if (utf16) {
      for (let i = start; i + 1 < end; i += 2) {
        if (raw[i] === 0 && raw[i + 1] === 0) {
          end = i;
          break;
        }
      }
      return new TextDecoder('utf-16le').decode(raw.subarray(start, end)).replace(/̌/g, '').trim();
    }
    let e = end;
    for (let i = start; i < e; i++) {
      if (raw[i] === 0) {
        e = i;
        break;
      }
    }
    return new TextDecoder('latin1').decode(raw.subarray(start, e)).trim();
  }

  private async getCommentBlock(): Promise<Uint8Array> {
    return this.readMem(0x33, 0x0100, 256);
  }

  /** Название прибора (задаётся в ComSoft), напр. «DL-237». */
  async getDeviceName(): Promise<string> {
    return Testo174Connection.parseField(await this.getCommentBlock(), 0x10, 16, true);
  }

  /** Тип прибора из блока строк, напр. «sto 174-2010». */
  async getDeviceTypeText(): Promise<string> {
    return Testo174Connection.parseField(await this.getCommentBlock(), 0x00, 16, false);
  }

  /** Серийный номер модуля влажности (только у 174H). */
  async getHumidityModuleSerial(): Promise<number> {
    const r = await this.readMem(0x34, 0x00fa, 4);
    return (((r[0] & 0xff) << 24) | ((r[1] & 0xff) << 16) | ((r[2] & 0xff) << 8) | (r[3] & 0xff)) >>> 0;
  }

  // ---------------- программа измерений ----------------

  async getConfig(): Promise<TestoConfig> {
    const c = await this.readMem(0x31, 0x0042, 27);
    console.log('TestoSerial: блок программы измерений (27 байт с 0x0042):',
      Array.from(c).map(b => b.toString(16).padStart(2, '0')).join(' '));
    return parseTestoConfig(c);
  }

  /** Сырой дамп памяти (команда 0x09): 38014 байт, без разбора. */
  async readRawDump(): Promise<Uint8Array> {
    await this.drain();
    await this.write([0xf0]);
    const frame = new Uint8Array([0xab, 0x01, CMD_ALL_DATA, 0, 0, 0]);
    frame[5] = crc8(frame, 5);
    await this.write(frame);
    return this.readExact(6 + 1000 * 38 + 8, 30000);
  }

  // ---------------- архив измерений ----------------

  /**
   * Выгрузка всей памяти (команда 0x09): 38014 байт — заголовок,
   * 1000 блоков по 38 байт (32 байта данных + CRC), хвост с указателем записи.
   * Данные: 8000 записей по 4 байта — int16 BE температура ×0,1 °C, int16 BE влажность ×0,1 %RH.
   */
  async readAllData(cfg: TestoConfig, hasHumidity: boolean): Promise<EClerkMeasurement[]> {
    return decodeTestoArchive(await this.readRawDump(), cfg, hasHumidity);
  }
}

interface TestoConfig {
  startCondition: number;
  intervalMin: number;
  nrOfReadings: number;
  delayStartTime: number;
  startYear: number;
  startMonth: number;
  startDay: number;
  startHour: number;
  startMinute: number;
}

/** Подключение к прибору testo 174 (по уже выданному разрешению либо через диалог выбора). */
async function withTestoConnection<T>(fn: (conn: Testo174Connection) => Promise<T>): Promise<T> {
  const serial = serialApi();

  let port = (await serial.getPorts()).find(p => p.getInfo().usbVendorId === VID_TESTO);
  if (!port) {
    port = await serial.requestPort({ filters: [{ usbVendorId: VID_TESTO }] }).catch((e: Error) => {
      if (/no port selected|user cancelled/i.test(e?.message || '')) {
        throw new Error('Прибор не выбран');
      }
      throw e;
    });
  }
  if (!port) {
    throw new Error(
      'testo 174 не найден. Убедитесь, что прибор подключён и в системе установлен драйвер FTDI с виртуальным COM-портом (VCP).'
    );
  }

  const conn = new Testo174Connection(port);
  await conn.open();
  try {
    return await fn(conn);
  } finally {
    await conn.close();
  }
}

/** Общая часть: идентификация прибора. */
async function readDevice(conn: Testo174Connection): Promise<EClerkDevice> {
  const serialNum = await conn.getDeviceSerial();
  const name = await conn.getDeviceName();
  const firmware = await conn.getFirmware();
  const mode = await conn.getMode();
  const config = await conn.getConfig();
  // Модуль влажности есть только у 174H
  const humSerial = await conn.getHumidityModuleSerial().catch(() => 0);
  const hasHumidity = humSerial !== 0 && humSerial !== 0xffffffff;
  return {
    model: hasHumidity ? 'Testo 174H' : 'Testo 174T',
    name,
    serial: serialNum,
    firmware: String(firmware),
    status: mode,
    periodSeconds: config.intervalMin * 60,
    channels: hasHumidity ? 2 : 1
  };
}

/** Только данные прибора (модель, имя, серийный номер, прошивка) — без чтения архива. */
export async function readTestoDeviceInfo(): Promise<EClerkReadResult> {
  return withTestoConnection(async conn => {
    const device = await readDevice(conn);
    return { device, measurements: [] };
  });
}

/** Прочитать архив измерений (вся память прибора). */
export async function readTestoArchive(): Promise<EClerkReadResult> {
  return withTestoConnection(async conn => {
    const device = await readDevice(conn);
    console.log('TestoSerial: прибор опознан, начинаем выгрузку памяти:', device);
    const config = await conn.getConfig();
    const measurements = await conn.readAllData(config, device.channels > 1);
    console.log('TestoSerial: выгрузка завершена, записей:', measurements.length);
    return { device, measurements };
  });
}

const toHex = (b: Uint8Array): string =>
  Array.from(b).map(x => x.toString(16).padStart(2, '0')).join(' ');

/**
 * Диагностика: читает «сырые» области памяти прибора и возвращает текстовый
 * отчёт (hex). Нужен для сопоставления с выгрузкой ComSoft — в частности,
 * чтобы найти, где прибор хранит фактическое время начала измерений.
 */
export async function dumpTestoDiagnostics(): Promise<string> {
  return withTestoConnection(async conn => {
    const device = await readDevice(conn);
    const cfg = await conn.getConfig();

    const info = await conn.readMem(0x30, 0x0002, 11);
    const comment = await conn.readMem(0x33, 0x0100, 256);
    const humSerial = await conn.readMem(0x34, 0x00fa, 4).catch(() => null);
    // Расширенные области вокруг известных блоков — могут содержать фактическое время старта
    const infoWide = await conn.readMem(0x30, 0x0000, 64).catch(() => null);
    const configWide = await conn.readMem(0x31, 0x0040, 64).catch(() => null);
    const dump = await conn.readRawDump();
    const ptr = ((dump[dump.length - 3] & 0xff) << 8) | (dump[dump.length - 2] & 0xff);

    const programStart = `${cfg.startYear}-${p2(cfg.startMonth)}-${p2(cfg.startDay)} ${p2(cfg.startHour)}:${p2(cfg.startMinute)}`;
    const firstRecordStart = new Date(getTestoFirstRecordTimestamp(cfg)).toISOString();

    const lines: string[] = [
      `Модель: ${device.model}`,
      `Серийный номер: ${device.serial}`,
      `Название: ${device.name}`,
      `Прошивка: ${device.firmware}`,
      `Режим: ${TESTO_MODES[device.status] ?? device.status}`,
      `Программа: старт ${programStart} UTC, задержка ${cfg.delayStartTime} мин, цикл ${cfg.intervalMin} мин, значений ${cfg.nrOfReadings}, условие старта ${cfg.startCondition}`,
      `Расчётное время первой записи: ${firstRecordStart}`,
      `Указатель записи: 0x${ptr.toString(16).toUpperCase()} (записей по указателю: ${Math.floor((ptr - 0x0200) / 4)})`,
      '',
      'Блок прибора (0x30 / 0x0002 / 11 байт):',
      toHex(info),
      '',
      'Блок программы измерений (0x31 / 0x0042 / 27 байт):',
      toHex(await conn.readMem(0x31, 0x0042, 27)),
      '',
      'Блок строк (0x33 / 0x0100 / 256 байт):',
      toHex(comment),
      '',
      `Серийный номер модуля влажности (0x34 / 0x00FA / 4 байта): ${humSerial ? toHex(humSerial) : 'недоступно'}`,
      '',
      `Блок прибора расширенный (0x30 / 0x0000 / 64 байта): ${infoWide ? '' : 'недоступно (NAK)'}`,
      ...(infoWide ? [toHex(infoWide)] : []),
      '',
      `Блок программы расширенный (0x31 / 0x0040 / 64 байта): ${configWide ? '' : 'недоступен (NAK)'}`,
      ...(configWide ? [toHex(configWide)] : []),
      '',
      'Хвост дампа (последние 16 байт):',
      toHex(dump.subarray(dump.length - 16)),
      '',
      `Полный дамп памяти (${dump.length} байт), hex:`,
      toHex(dump)
    ];

    return lines.join('\n');
  });
}
