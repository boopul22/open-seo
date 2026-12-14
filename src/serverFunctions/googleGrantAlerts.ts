import { createServerFn } from "@tanstack/react-start";
import { GoogleGrantAlerts } from "@/server/features/google/GoogleGrantAlerts";
import { requireAuthenticatedContext } from "@/serverFunctions/middleware";

/** The signed-in user's Google connections that Google stopped accepting. */
export const getGoogleGrantAlerts = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .handler(async ({ context }) =>
    GoogleGrantAlerts.listForUser(context.userId),
  );
