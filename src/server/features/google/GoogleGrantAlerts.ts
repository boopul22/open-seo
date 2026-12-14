import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  ga4Connections,
  googleGrantAlerts,
  gscConnections,
  user,
} from "@/db/schema";
import { sendAlertEmail } from "@/server/email/alertEmail";
import { GA4_OAUTH_PROVIDER_ID } from "@/shared/ga4";
import { GSC_OAUTH_PROVIDER_ID } from "@/shared/gsc";
import type { GoogleLinkProvider } from "@/shared/google-link";

// A Google sign-in (Search Console or Analytics) that Google stopped honouring.
// Recorded when a token refresh is refused, cleared when the user reconnects
// or a refresh works again. The app shows a banner, every MCP tool reply
// carries a notice, and the user gets one email per breakage.

const PROVIDERS: Record<
  string,
  { name: string; link: GoogleLinkProvider } | undefined
> = {
  [GSC_OAUTH_PROVIDER_ID]: { name: "Google Search Console", link: "gsc" },
  [GA4_OAUTH_PROVIDER_ID]: { name: "Google Analytics", link: "ga4" },
};

type GrantRef = {
  accountRowId: string;
  userId: string;
  providerId: string;
  googleAccountId: string;
};

export type GoogleGrantAlert = {
  provider: GoogleLinkProvider;
  providerName: string;
  googleEmail: string | null;
  failedAt: string;
  /** Search Console sites or Analytics properties that stopped updating. */
  affected: string[];
};

/** What each broken grant still feeds, and the Google email it signed in as. */
async function describe(
  userId: string,
  providerId: string,
  googleAccountId: string,
) {
  if (providerId === GSC_OAUTH_PROVIDER_ID) {
    const rows = await db
      .select({
        name: gscConnections.siteUrl,
        email: gscConnections.connectedAccountEmail,
      })
      .from(gscConnections)
      .where(
        and(
          eq(gscConnections.connectedByUserId, userId),
          eq(gscConnections.gscAccountId, googleAccountId),
        ),
      );
    return rows;
  }
  return db
    .select({
      name: ga4Connections.propertyDisplayName,
      email: ga4Connections.connectedAccountEmail,
    })
    .from(ga4Connections)
    .where(
      and(
        eq(ga4Connections.connectedByUserId, userId),
        eq(ga4Connections.ga4AccountId, googleAccountId),
      ),
    );
}

function appOrigin() {
  const configured = env.BETTER_AUTH_URL?.trim();
  return configured ? new URL(configured).origin : null;
}

/** Notice text for MCP replies and the email body. */
export function grantAlertText(alerts: GoogleGrantAlert[]) {
  const origin = appOrigin();
  const lines = alerts.map((alert) => {
    const who = alert.googleEmail ? ` (${alert.googleEmail})` : "";
    const what =
      alert.affected.length > 0
        ? ` OpenSEO can't read ${alert.affected.join(", ")} until it's reconnected.`
        : "";
    return `- ${alert.providerName}${who} stopped working on ${alert.failedAt.slice(0, 10)}: Google no longer accepts OpenSEO's sign-in.${what}`;
  });
  return [
    "Your Google connection needs to be reconnected:",
    ...lines,
    `Reconnect it on the OpenSEO website${origin ? ` (${origin})` : ""}: the banner at the top of any page has a Reconnect button.`,
  ].join("\n");
}

async function notifyByEmail(ref: GrantRef) {
  const [owner] = await db
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, ref.userId))
    .limit(1);
  if (!owner?.email) return;
  const alerts = await listForUser(ref.userId);
  const alert = alerts.find(
    (item) => PROVIDERS[ref.providerId]?.link === item.provider,
  );
  if (!alert) return;
  const sent = await sendAlertEmail({
    to: owner.email,
    subject: `Your OpenSEO ${alert.providerName} connection has expired`,
    text: grantAlertText([alert]),
  });
  if (sent) {
    await db
      .update(googleGrantAlerts)
      .set({ notifiedAt: new Date().toISOString() })
      .where(eq(googleGrantAlerts.accountRowId, ref.accountRowId));
  }
}

/** Google refused this grant's refresh token: remember it, email once. */
async function recordFailure(ref: GrantRef, reason: string) {
  if (!PROVIDERS[ref.providerId]) return;
  const inserted = await db
    .insert(googleGrantAlerts)
    .values({ ...ref, reason, failedAt: new Date().toISOString() })
    .onConflictDoNothing()
    .returning({ accountRowId: googleGrantAlerts.accountRowId });
  if (inserted.length === 0) return;
  console.warn(
    `[google-grant] ${ref.providerId} grant for user ${ref.userId} stopped working: ${reason}`,
  );
  try {
    await notifyByEmail(ref);
  } catch (error) {
    console.error("[google-grant] could not send the expiry email", error);
  }
}

/** The grant works again (refreshed, or the user reconnected). */
async function clear(ref: Omit<GrantRef, "accountRowId">) {
  await db
    .delete(googleGrantAlerts)
    .where(
      and(
        eq(googleGrantAlerts.userId, ref.userId),
        eq(googleGrantAlerts.providerId, ref.providerId),
        eq(googleGrantAlerts.googleAccountId, ref.googleAccountId),
      ),
    );
}

async function clearByRow(accountRowId: string) {
  await db
    .delete(googleGrantAlerts)
    .where(eq(googleGrantAlerts.accountRowId, accountRowId));
}

async function listForUser(userId: string): Promise<GoogleGrantAlert[]> {
  const rows = await db
    .select()
    .from(googleGrantAlerts)
    .where(eq(googleGrantAlerts.userId, userId));
  return Promise.all(
    rows.flatMap((row) => {
      const provider = PROVIDERS[row.providerId];
      if (!provider) return [];
      return [
        describe(userId, row.providerId, row.googleAccountId).then((feeds) => ({
          provider: provider.link,
          providerName: provider.name,
          googleEmail: feeds.find((feed) => feed.email)?.email ?? null,
          failedAt: row.failedAt,
          affected: [...new Set(feeds.map((feed) => feed.name))],
        })),
      ];
    }),
  );
}

export const GoogleGrantAlerts = {
  recordFailure,
  clear,
  clearByRow,
  listForUser,
};
