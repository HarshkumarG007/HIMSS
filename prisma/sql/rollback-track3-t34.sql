-- Rollback for Track 3 / T3.4 migration (20261231000000_track3_facility_membership_check)
-- Preserves public.user_has_other_org_membership(text) and all existing tables/data untouched.
DROP FUNCTION IF EXISTS public.user_has_other_facility_membership(text);
