-- Wayfinder end-to-end test data. Deterministic: every count and value is fixed.
-- Run with: bq query --use_legacy_sql=false --location=EU < seed.sql  (after replacing @PROJECT@)
CREATE SCHEMA IF NOT EXISTS `@PROJECT@.wayfinder_e2e` OPTIONS (location = 'EU');

CREATE OR REPLACE TABLE `@PROJECT@.wayfinder_e2e.rides`
OPTIONS (description = 'Wayfinder E2E test data: 1,200 made-up taxi rides') AS
SELECT
  CONCAT('R', CAST(10000 + i AS STRING)) AS trip_id,
  CASE WHEN i < 480 THEN 'London' WHEN i < 780 THEN 'Manchester' WHEN i < 960 THEN 'Leeds'
       WHEN i < 1080 THEN 'Bristol' ELSE 'Edinburgh' END AS city,
  CASE MOD(i, 4) WHEN 0 THEN 'Standard' WHEN 1 THEN 'Comfort' WHEN 2 THEN 'Exec' ELSE 'XL' END AS car,
  ROUND(5 + MOD(i * 37, 200) / 4, 2) AS price,
  ROUND(1 + MOD(i * 13, 90) / 10, 1) AS distance_km,
  DATE_ADD(DATE '2024-01-01', INTERVAL MOD(i * 7, 731) DAY) AS ride_date,
  TIMESTAMP_ADD(TIMESTAMP '2024-01-01 00:00:00+00', INTERVAL MOD(i * 7, 731) * 24 + MOD(i, 24) HOUR) AS start_time,
  IF(MOD(i, 20) = 0, NULL, 1 + MOD(i * 3, 5)) AS stars,
  MOD(i, 25) = 0 AS is_cancelled,
  CASE MOD(i, 6) WHEN 0 THEN 'Driver was friendly and quick' WHEN 1 THEN 'Car was clean and comfortable'
       WHEN 2 THEN 'Long wait at the pickup point' WHEN 3 THEN 'Friendly driver, clean car'
       ELSE NULL END AS rider_note,
  CASE WHEN MOD(i, 10) = 7 THEN 'Ireland' WHEN MOD(i, 10) = 9 THEN 'France' ELSE 'United Kingdom' END AS rider_country
FROM UNNEST(GENERATE_ARRAY(0, 1199)) AS i;

CREATE OR REPLACE TABLE `@PROJECT@.wayfinder_e2e.cities`
OPTIONS (description = 'Wayfinder E2E test data: cities') AS
SELECT * FROM UNNEST([
  STRUCT('London' AS city, 'England' AS nation, 8866000 AS population),
  STRUCT('Manchester' AS city, 'England' AS nation, 568000 AS population),
  STRUCT('Leeds' AS city, 'England' AS nation, 812000 AS population),
  STRUCT('Bristol' AS city, 'England' AS nation, 479000 AS population),
  STRUCT('Edinburgh' AS city, 'Scotland' AS nation, 514000 AS population),
  STRUCT('Cardiff' AS city, 'Wales' AS nation, 372000 AS population),
  STRUCT('Belfast' AS city, 'Northern Ireland' AS nation, 345000 AS population)
]);

CREATE OR REPLACE VIEW `@PROJECT@.wayfinder_e2e.london_rides`
OPTIONS (description = 'Wayfinder E2E test data: rides in London') AS
SELECT * FROM `@PROJECT@.wayfinder_e2e.rides` WHERE city = 'London';
