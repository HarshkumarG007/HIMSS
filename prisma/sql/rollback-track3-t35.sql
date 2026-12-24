-- Rollback note for Track 3 Security Review Remediations (20270103000000_track3_security_review_fixes)
-- This migration exclusively hardens existing Track 3 RPC bodies via CREATE OR REPLACE FUNCTION
-- and backfills NULL User.mfaGraceStartedAt on facility-scoped ADMINs (zero tables/columns dropped).
-- To revert safely, re-apply migrations #28/#29/#30 or roll forward. No data is deleted.
SELECT '20270103000000_track3_security_review_fixes uses forward CREATE OR REPLACE FUNCTION only' AS notice;
