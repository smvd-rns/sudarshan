-- Portal Access Settings (e.g. KMS Portal visibility control)
CREATE TABLE IF NOT EXISTS public.portal_access_settings (
  id TEXT PRIMARY KEY,
  access_mode TEXT NOT NULL DEFAULT 'bcdb' CHECK (access_mode IN ('all', 'bcdb', 'selected', 'bcdb_and_selected')),
  allowed_emails TEXT[] NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- If the table already exists, update the CHECK constraint to allow 'bcdb_and_selected'
ALTER TABLE public.portal_access_settings
  DROP CONSTRAINT IF EXISTS portal_access_settings_access_mode_check;
ALTER TABLE public.portal_access_settings
  ADD CONSTRAINT portal_access_settings_access_mode_check
  CHECK (access_mode IN ('all', 'bcdb', 'selected', 'bcdb_and_selected'));

-- Seed default KMS portal access setting (BCDB group by default)
INSERT INTO public.portal_access_settings (id, access_mode, allowed_emails)
VALUES ('kms_portal', 'bcdb', '{}')
ON CONFLICT (id) DO NOTHING;
