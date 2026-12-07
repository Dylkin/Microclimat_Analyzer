ALTER TABLE staff_positions
  ADD COLUMN IF NOT EXISTS vacation_days INTEGER NOT NULL DEFAULT 28;

CREATE TABLE IF NOT EXISTS staff_vacation_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  position_id UUID NOT NULL REFERENCES staff_positions(id) ON DELETE CASCADE,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  year INTEGER NOT NULL,
  days_count INTEGER NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  CONSTRAINT staff_vacation_periods_dates_check CHECK (start_date <= end_date),
  CONSTRAINT staff_vacation_periods_days_count_check CHECK (days_count > 0)
);

CREATE INDEX IF NOT EXISTS idx_staff_vacation_periods_position_year
  ON staff_vacation_periods(position_id, year);
