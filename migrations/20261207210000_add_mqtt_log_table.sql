CREATE TABLE IF NOT EXISTS mqtt_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  topic TEXT NOT NULL,
  payload TEXT,
  received_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mqtt_log_received_at ON mqtt_log(received_at DESC);
CREATE INDEX IF NOT EXISTS idx_mqtt_log_topic ON mqtt_log(topic);
