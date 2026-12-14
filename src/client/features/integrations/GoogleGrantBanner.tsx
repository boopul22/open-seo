import { WarningIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Btn } from "@/client/components/optic";
import { startGoogleLink } from "@/client/features/integrations/startGoogleLink";
import { AppBanner } from "@/client/layout/AppBanner";
import { getGoogleGrantAlerts } from "@/serverFunctions/googleGrantAlerts";

/** Shown on every page while a Google connection needs reconnecting. */
export function GoogleGrantBanner() {
  const query = useQuery({
    queryKey: ["googleGrantAlerts"],
    queryFn: () => getGoogleGrantAlerts(),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: true,
  });
  const [linking, setLinking] = useState<string | null>(null);
  if (!query.data || query.data.length === 0) return null;
  return (
    <>
      {query.data.map((alert) => {
        const key = `${alert.provider}|${alert.googleEmail ?? ""}`;
        return (
          <AppBanner
            key={key}
            variant="warning"
            icon={<WarningIcon aria-hidden />}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                <b>
                  Your {alert.providerName} connection
                  {alert.googleEmail ? ` (${alert.googleEmail})` : ""} has
                  expired.
                </b>{" "}
                Google stopped accepting OpenSEO&rsquo;s sign-in on{" "}
                {new Date(alert.failedAt).toLocaleDateString()}
                {alert.affected.length > 0
                  ? `, so ${alert.affected.join(", ")} stopped updating`
                  : ""}
                . Reconnect to restore it.
              </span>
              <Btn
                variant="primary"
                size="sm"
                pending={linking === key}
                onClick={() => {
                  setLinking(key);
                  void startGoogleLink(
                    alert.provider,
                    window.location.href,
                  ).then((redirecting) => {
                    if (!redirecting) setLinking(null);
                  });
                }}
              >
                Reconnect{" "}
                {alert.provider === "gsc" ? "Search Console" : "Analytics"}
              </Btn>
            </div>
          </AppBanner>
        );
      })}
    </>
  );
}
