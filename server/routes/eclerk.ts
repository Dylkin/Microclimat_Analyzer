import express from 'express';
import { execFile } from 'child_process';
import path from 'path';
import fs from 'fs';

const router = express.Router();

// Fat-jar утилиты чтения логгеров EClerk-M по USB HID (собирается: mvn -f eclerk-reader/pom.xml package)
const JAR_PATH =
  process.env.ECLERK_JAR_PATH ||
  path.join(process.cwd(), 'eclerk-reader', 'target', 'eclerk-reader-jar-with-dependencies.jar');

const JAVA_TIMEOUT_MS = 5 * 60 * 1000; // чтение архива flash 1 МБ по HID может занять минуты
const JAVA_INFO_TIMEOUT_MS = 30 * 1000; // идентификация прибора — быстрая операция
const MAX_BUFFER = 256 * 1024 * 1024;

/** Запускает Java-утилиту и возвращает разобранный JSON из stdout. */
function runEClerkTool(args: string[], timeoutMs: number, res: express.Response) {
  if (!fs.existsSync(JAR_PATH)) {
    res.status(500).json({
      error: `Утилита чтения EClerk не найдена: ${JAR_PATH}. Соберите её командой: mvn -f eclerk-reader/pom.xml package`
    });
    return;
  }

  execFile(
    'java',
    ['-Dstdout.encoding=UTF-8', '--enable-native-access=ALL-UNNAMED', '-jar', JAR_PATH, ...args],
    { timeout: timeoutMs, maxBuffer: MAX_BUFFER, windowsHide: true },
    (error, stdout, stderr) => {
      if (stderr) {
        console.log('EClerk: stderr:', stderr);
      }

      // Даже при ненулевом коде выхода утилита печатает JSON с полем "error" в stdout —
      // это прибор не найден / обрыв связи, сообщение полезнее текста ошибки процесса
      try {
        const result = JSON.parse(stdout);
        if (result.error) {
          console.warn('EClerk: прибор вернул ошибку:', result.error);
          res.status(400).json({ error: result.error });
          return;
        }
        if (error) {
          console.error('EClerk: ошибка чтения логгера:', error.message);
          res.status(502).json({ error: `Ошибка чтения логгера: ${error.message}` });
          return;
        }
        console.log('EClerk: прочитано измерений:', result.measurements?.length);
        res.json(result);
      } catch (parseError) {
        if (error) {
          const timedOut = (error as NodeJS.ErrnoException).killed;
          console.error('EClerk: ошибка запуска/чтения:', error.message);
          res.status(502).json({
            error: timedOut
              ? 'Превышено время ожидания ответа логгера. Проверьте подключение прибора.'
              : `Ошибка чтения логгера: ${error.message}`
          });
          return;
        }
        console.error('EClerk: не удалось разобрать ответ утилиты:', parseError, 'stdout:', stdout.slice(0, 500));
        res.status(500).json({ error: 'Не удалось разобрать ответ утилиты чтения EClerk' });
      }
    }
  );
}

// GET /api/eclerk/read - прочитать архив с подключённого по USB логгера EClerk-M
router.get('/read', (req, res) => {
  console.log('EClerk: запуск чтения архива логгера, jar:', JAR_PATH);
  runEClerkTool([], JAVA_TIMEOUT_MS, res);
});

// GET /api/eclerk/info - только данные прибора (модель, имя, серийный номер, прошивка)
router.get('/info', (req, res) => {
  console.log('EClerk: запуск чтения данных прибора, jar:', JAR_PATH);
  runEClerkTool(['info'], JAVA_INFO_TIMEOUT_MS, res);
});

export default router;
