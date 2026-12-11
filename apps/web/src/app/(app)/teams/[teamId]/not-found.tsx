import { PageMessage } from "@/components/kit/empty-state";
import { ListPage } from "@/components/kit/list-page";

// Shown for a page that does not exist, a team that does not exist, and a team the user
// does not belong to, alike, so the page does not tell which teams exist.
export default function TeamNotFound() {
  return (
    <ListPage
      bar={{
        breadcrumb: [{ label: "Page not found" }],
        actions: { primary: { label: "Go to your teams", href: "/teams" } },
      }}
    >
      <PageMessage>This page does not exist, or you do not have access to it.</PageMessage>
    </ListPage>
  );
}
