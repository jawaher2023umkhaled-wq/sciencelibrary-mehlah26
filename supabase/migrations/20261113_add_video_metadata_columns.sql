-- ==============================================================================
-- Migration: Add missing video & metadata columns to public.resources
-- Verified existing columns on live DB prior to migration:
--   id, title, description, subject, grade, type, url, download_url,
--   created_at, status, user_id, published_at, author_name, thumbnail_url
-- Note: Adds ONLY the 6 missing nullable columns without altering existing data,
--       Storage bucket configuration, or RLS policies.
-- ==============================================================================

ALTER TABLE public.resources
  ADD COLUMN IF NOT EXISTS video_source TEXT,
  ADD COLUMN IF NOT EXISTS video_duration TEXT,
  ADD COLUMN IF NOT EXISTS unit TEXT,
  ADD COLUMN IF NOT EXISTS topic TEXT,
  ADD COLUMN IF NOT EXISTS tags TEXT[],
  ADD COLUMN IF NOT EXISTS usage_rights TEXT;

NOTIFY pgrst, 'reload schema';
