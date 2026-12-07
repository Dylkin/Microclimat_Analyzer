import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const PASSWD_PATH = '/etc/mosquitto/auth/passwd';

const fixPasswdPermissions = async () => {
  await execFileAsync('chmod', ['640', PASSWD_PATH]);
};

const reloadMosquitto = async () => {
  await execFileAsync('sudo', ['-n', 'systemctl', 'reload', 'mosquitto']);
};

export const upsertMqttUser = async (imei: string, password: string) => {
  await execFileAsync('mosquitto_passwd', ['-b', PASSWD_PATH, imei, password]);
  await fixPasswdPermissions();
  await reloadMosquitto();
};

export const deleteMqttUser = async (imei: string) => {
  try {
    await execFileAsync('mosquitto_passwd', ['-D', PASSWD_PATH, imei]);
    await fixPasswdPermissions();
    await reloadMosquitto();
  } catch (error: any) {
    if (error?.stderr?.includes('not found')) return;
    throw error;
  }
};
