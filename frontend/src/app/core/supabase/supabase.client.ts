import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../../../environments/environment';

/**
 * Snapshot of Supabase auth-related URL parameters captured synchronously at module load,
 * before `createClient()` (`detectSessionInUrl: true`) consumes and strips the hash/query string.
 */
export interface InitialAuthUrlState {
  /** Raw query string present when the application loaded. */
  search: string;
  /** Raw URL hash fragment present when the application loaded. */
  hash: string;
  /** True when initial URL parameters indicate a Supabase password recovery redirect. */
  hasRecoveryParam: boolean;
  /** True when initial URL parameters contain an auth error (`error` or `error_code`). */
  hasAuthError: boolean;
  /** Error code extracted from initial query or hash params, if present. */
  errorCode: string | null;
  /** Human-readable error description extracted from initial query or hash params, if present. */
  errorDescription: string | null;
}

/**
 * Parses URL query and hash parameters synchronously before Supabase strips them.
 */
export function parseAuthUrlState(search: string, hash: string): InitialAuthUrlState {
  const searchParams = new URLSearchParams(search);
  const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);

  const errorCode =
    searchParams.get('error_code') ??
    hashParams.get('error_code') ??
    searchParams.get('error') ??
    hashParams.get('error');

  const errorDescription =
    searchParams.get('error_description') ?? hashParams.get('error_description');

  const hasRecoveryParam =
    searchParams.get('type') === 'recovery' ||
    hashParams.get('type') === 'recovery' ||
    hashParams.has('access_token') ||
    searchParams.has('code') ||
    searchParams.has('token_hash');

  return {
    search,
    hash,
    hasRecoveryParam,
    hasAuthError: errorCode !== null,
    errorCode,
    errorDescription,
  };
}

/**
 * Synchronous auth URL snapshot captured prior to Supabase client initialization.
 */
export const initialAuthUrl: InitialAuthUrlState =
  typeof window !== 'undefined'
    ? parseAuthUrlState(window.location.search, window.location.hash)
    : parseAuthUrlState('', '');

/** Shared Supabase client instance (singleton). */
export const supabase: SupabaseClient = createClient(
  environment.supabase.url,
  environment.supabase.anonKey,
);
