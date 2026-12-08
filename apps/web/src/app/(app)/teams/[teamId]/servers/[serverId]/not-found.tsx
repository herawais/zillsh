import { PageHeader } from "@/components/kit/page-header";

export default function ServerNotFound() {
  return <PageHeader breadcrumb={[]} title="Server not found" meta="This server does not exist in this team." />;
}
