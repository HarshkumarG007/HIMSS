-- Lock-free monotonic PostgreSQL sequences replacing row-locked UhidCounter / BillCounter UPSERTs
-- under high concurrent patient registration and billing load.
-- Preserves UhidCounter / BillCounter tables for zero-breakage schema backward compatibility.

CREATE SEQUENCE IF NOT EXISTS "uhid_seq"
  AS BIGINT
  START WITH 1
  INCREMENT BY 1
  NO MINVALUE
  NO MAXVALUE
  CACHE 1;

CREATE SEQUENCE IF NOT EXISTS "bill_seq"
  AS BIGINT
  START WITH 1
  INCREMENT BY 1
  NO MINVALUE
  NO MAXVALUE
  CACHE 1;

SELECT setval(
  '"uhid_seq"',
  GREATEST(
    COALESCE((SELECT MAX("lastNumber") FROM "UhidCounter"), 0),
    COALESCE((
      SELECT MAX((regexp_match("uhid", '-([0-9]+)$'))[1]::bigint)
      FROM "Patient"
      WHERE "uhid" ~ '-[0-9]+$'
    ), 0),
    1
  ),
  EXISTS(SELECT 1 FROM "Patient") OR EXISTS(SELECT 1 FROM "UhidCounter")
);

SELECT setval(
  '"bill_seq"',
  GREATEST(
    COALESCE((SELECT MAX("lastNumber") FROM "BillCounter"), 0),
    COALESCE((
      SELECT MAX((regexp_match("billNumber", '-([0-9]+)$'))[1]::bigint)
      FROM "Bill"
      WHERE "billNumber" ~ '-[0-9]+$'
    ), 0),
    1
  ),
  EXISTS(SELECT 1 FROM "Bill") OR EXISTS(SELECT 1 FROM "BillCounter")
);
