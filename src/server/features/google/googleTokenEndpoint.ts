import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { z } from "zod";
import { getAuth } from "@/lib/auth";

// Google's token endpoint and the encryption of the tokens it returns, shared
// by the consent callback and access-token refresh in googleOAuth.ts.

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
// Google's token endpoint answers in well under a second; past this it is down.
export const TOKEN_TIMEOUT_MS = 10_000;

const googleTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().optional(),
  refresh_token: z.string().optional(),
  scope: z.string().optional(),
  id_token: z.string().optional(),
});

export type GoogleTokenResponse = z.infer<typeof googleTokenResponseSchema>;

/** Token encryption matches Better Auth's own `account` rows so grants
 *  written before this module (and google social-login rows) stay readable. */
export async function tokenCrypto() {
  const ctx = await getAuth().$context;
  const enabled = Boolean(ctx.options.account?.encryptOAuthTokens);
  return {
    encrypt: (value: string) =>
      enabled
        ? symmetricEncrypt({ key: ctx.secretConfig, data: value })
        : value,
    decrypt: (value: string) =>
      enabled
        ? symmetricDecrypt({ key: ctx.secretConfig, data: value })
        : value,
  };
}

/** Google's token endpoint; `error` holds Google's reason when it rejects the
 *  grant ("invalid_grant" for an expired or revoked one). A slow endpoint
 *  rejects with a TimeoutError instead, which callers must not read as a
 *  revoked grant. */
export async function fetchTokens(params: Record<string, string>) {
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
  });
  if (!response.ok) {
    // Google's reason ("invalid_grant: Token has been expired or revoked.")
    // is the only clue to why a connection died; the body holds no token.
    const body = await response.text().catch(() => "");
    const reason = /"error"\s*:\s*"([^"]+)"/.exec(body)?.[1] ?? "unknown";
    const detail = /"error_description"\s*:\s*"([^"]+)"/.exec(body)?.[1];
    const error = `${reason}${detail ? `: ${detail}` : ""}`;
    console.warn(
      `[google-oauth] token request refused (${response.status}): ${error}`,
    );
    return { ok: false as const, error };
  }
  return {
    ok: true as const,
    tokens: googleTokenResponseSchema.parse(await response.json()),
  };
}
