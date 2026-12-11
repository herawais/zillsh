import { PageMessage } from "@/components/kit/empty-state";
import { ListPage } from "@/components/kit/list-page";

export default function ServerNotFound() {
  return (
    <ListPage bar={{ breadcrumb: [{ label: "Server not found" }] }}>
      <PageMessage>This server does not exist in this team.</PageMessage>
    </ListPage>
  );
}
