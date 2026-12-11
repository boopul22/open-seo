import { createFileRoute } from "@tanstack/react-router";
import { WebVitalsPage } from "@/client/features/web-vitals/WebVitalsPage";
import { pageHead } from "@/client/lib/pageHead";

export const Route = createFileRoute("/_app/p/$projectId/web-vitals")({
  head: () => pageHead("Web Vitals"),
  component: WebVitalsRoute,
});

function WebVitalsRoute() {
  const { projectId } = Route.useParams();
  return <WebVitalsPage projectId={projectId} />;
}
