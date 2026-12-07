CREATE TABLE IF NOT EXISTS data_collection_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  login VARCHAR(255) NOT NULL,
  password VARCHAR(255) NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_data_collection_devices_name ON data_collection_devices(name);
CREATE UNIQUE INDEX IF NOT EXISTS idx_data_collection_devices_login ON data_collection_devices(login);
CREATE INDEX IF NOT EXISTS idx_data_collection_devices_updated_at ON data_collection_devices(updated_at);
