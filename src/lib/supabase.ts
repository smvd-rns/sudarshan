import { createClient } from './local-db-client';

export const supabase = createClient('sudarshan');
export const supabaseAdmin = createClient('sudarshan');
