-- Portal Access Settings (e.g. KMS Portal visibility control)
CREATE TABLE IF NOT EXISTS public.portal_access_settings (
  id TEXT PRIMARY KEY,
  access_mode TEXT NOT NULL DEFAULT 'bcdb' CHECK (access_mode IN ('all', 'bcdb', 'selected', 'bcdb_and_selected')),
  allowed_emails TEXT[] NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- Seed default KMS portal access setting (BCDB group by default)
INSERT INTO public.portal_access_settings (id, access_mode, allowed_emails)
VALUES ('kms_portal', 'bcdb', '{}')
ON CONFLICT (id) DO NOTHING;
