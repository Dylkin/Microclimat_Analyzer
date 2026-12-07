ALTER TABLE data_collection_devices
  ADD COLUMN IF NOT EXISTS network_type VARCHAR(10),
  ADD COLUMN IF NOT EXISTS signal_level INTEGER;
