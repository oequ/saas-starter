/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_INBOX_ENABLED?: string;
  readonly VITE_OPERATION_TRACES_ENABLED?: string;
  readonly VITE_OPERATIONS_ENABLED?: string;
  readonly VITE_OPERATIONS_LABEL?: string;
  readonly VITE_GORECORE_PORTS?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_BILLING_PROVIDER?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
