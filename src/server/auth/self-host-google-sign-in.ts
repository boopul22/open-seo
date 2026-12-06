import { getAuthMode } from "@/lib/auth-mode";

type GoogleSignInEnv = {
  AUTH_MODE?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
};

// Self-hosted password mode offers "Continue with Google" for existing
// accounts once the operator sets the Google OAuth client it already uses for
// Search Console (docs/SELF_HOSTING_GOOGLE_SEARCH_CONSOLE.md).
export function isSelfHostGoogleSignInConfigured(env: GoogleSignInEnv) {
  return (
    getAuthMode(env.AUTH_MODE) === "password" &&
    Boolean(env.GOOGLE_CLIENT_ID?.trim()) &&
    Boolean(env.GOOGLE_CLIENT_SECRET?.trim())
  );
}
