ALTER TABLE price_checks ADD COLUMN google_price_level TEXT;
ALTER TABLE price_checks ADD COLUMN google_typical_low REAL;
ALTER TABLE price_checks ADD COLUMN google_typical_high REAL;
ALTER TABLE price_checks ADD COLUMN google_lowest_price REAL;

CREATE TABLE IF NOT EXISTS account_exhausted (
  day TEXT NOT NULL,
  account TEXT NOT NULL,
  PRIMARY KEY (day, account)
);
