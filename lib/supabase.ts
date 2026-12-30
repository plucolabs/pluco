"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const FALLBACK_URL = "https://yoobqiijmwgfgwxfxftsl.supabase.co";
const FALLBACK_KEY = "sb_publishable_3UpAOf75VnHjdlQFsnBMNQ_5CHWFVdW";

let client: SupabaseClient | null = null;

/**
 * Browser Supabase client for PLUCO wallet accounts. There is one kind of
 * PLUCO account — the wallet: the session is a Sign-In with Ethereum (web3)
 * session created by lib/wallet-session.ts for the connected wallet, used
 * for artwork and collection-profile uploads. No passwords.
 */
export function supabaseBrowser(): SupabaseClient {
  if (!client) {
    client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL || FALLBACK_URL,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || FALLBACK_KEY,
    );
  }
  return client;
}
