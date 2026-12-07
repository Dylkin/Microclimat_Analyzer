ALTER TABLE data_collection_devices RENAME COLUMN login TO imei_modem;

ALTER TABLE data_collection_devices
  ADD COLUMN IF NOT EXISTS gps_latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS gps_longitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS gps_updated_at TIMESTAMP WITH TIME ZONE;

DROP INDEX IF EXISTS idx_data_collection_devices_login;
CREATE UNIQUE INDEX IF NOT EXISTS idx_data_collection_devices_imei_modem ON data_collection_devices(imei_modem);
