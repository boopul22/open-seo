import { env } from "cloudflare:workers";

const RESEND_URL = "https://api.resend.com/emails";

/**
 * Sends a plain-text notice through Resend when RESEND_API_KEY and
 * ALERT_EMAIL_FROM are set; otherwise does nothing and returns false, so a
 * deployment without email still shows the alert in the app and over MCP.
 */
export async function sendAlertEmail(input: {
  to: string;
  subject: string;
  text: string;
}): Promise<boolean> {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.ALERT_EMAIL_FROM?.trim();
  if (!apiKey || !from) return false;
  const response = await fetch(RESEND_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: input.subject,
      text: input.text,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    console.warn(
      `[alert-email] Resend refused the email (${response.status}): ${(await response.text()).slice(0, 200)}`,
    );
    return false;
  }
  return true;
}
