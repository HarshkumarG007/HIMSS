-- Additive NFKC normalization backfill for canonical patient identity columns
-- Preserves existing patient rows cleanly and matches src/lib/patient-identity.ts (normalize("NFKC"))

UPDATE "Patient"
SET
  "canonicalName" = lower(regexp_replace(btrim(normalize("fullName", NFKC)), '\s+', ' ', 'g')),
  "canonicalPhone" = CASE
    WHEN length(regexp_replace(normalize("phone", NFKC), '\D', '', 'g')) = 12
     AND regexp_replace(normalize("phone", NFKC), '\D', '', 'g') LIKE '91%'
      THEN substr(regexp_replace(normalize("phone", NFKC), '\D', '', 'g'), 3)
    WHEN length(regexp_replace(normalize("phone", NFKC), '\D', '', 'g')) = 11
     AND regexp_replace(normalize("phone", NFKC), '\D', '', 'g') LIKE '0%'
      THEN substr(regexp_replace(normalize("phone", NFKC), '\D', '', 'g'), 2)
    ELSE regexp_replace(normalize("phone", NFKC), '\D', '', 'g')
  END
WHERE
  "canonicalName" IS DISTINCT FROM lower(regexp_replace(btrim(normalize("fullName", NFKC)), '\s+', ' ', 'g'))
  OR "canonicalPhone" IS DISTINCT FROM (
    CASE
      WHEN length(regexp_replace(normalize("phone", NFKC), '\D', '', 'g')) = 12
       AND regexp_replace(normalize("phone", NFKC), '\D', '', 'g') LIKE '91%'
        THEN substr(regexp_replace(normalize("phone", NFKC), '\D', '', 'g'), 3)
      WHEN length(regexp_replace(normalize("phone", NFKC), '\D', '', 'g')) = 11
       AND regexp_replace(normalize("phone", NFKC), '\D', '', 'g') LIKE '0%'
        THEN substr(regexp_replace(normalize("phone", NFKC), '\D', '', 'g'), 2)
      ELSE regexp_replace(normalize("phone", NFKC), '\D', '', 'g')
    END
  );
