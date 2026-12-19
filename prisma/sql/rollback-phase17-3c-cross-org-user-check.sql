-- Rollback reference for Phase 17.3-C (20261228000000_phase17_3c_cross_org_user_check)
DROP FUNCTION IF EXISTS public.user_has_other_org_membership(text);
