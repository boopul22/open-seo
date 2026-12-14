import { createFileRoute } from "@tanstack/react-router";
import { IndexingPage } from "@/client/features/indexing/IndexingPage";
import { pageHead } from "@/client/lib/pageHead";

export const Route = createFileRoute("/_app/p/$projectId/indexing")({
  head: () => pageHead("Page indexing"),
  component: IndexingRoute,
});

function IndexingRoute() {
  const { projectId } = Route.useParams();
  return <IndexingPage projectId={projectId} />;
}
