/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GORECORE_PORTS?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_BILLING_PROVIDER?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
