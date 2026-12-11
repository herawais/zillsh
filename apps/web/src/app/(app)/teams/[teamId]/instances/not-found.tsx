"use client";

import { useParams } from "next/navigation";
import { PageMessage } from "@/components/kit/empty-state";
import { ListPage } from "@/components/kit/list-page";

// Here rather than under [instanceId]: a segment's not-found catches what its
// children throw, and the instance's layout is the one that finds it missing.
// A client component, as not-found pages get no params.
export default function InstanceNotFound() {
  const { teamId } = useParams<{ teamId: string }>();
  const instances = `/teams/${teamId}/instances`;
  return (
    <ListPage
      bar={{
        breadcrumb: [{ label: "Instances", href: instances }, { label: "Instance not found" }],
        actions: { primary: { label: "Open the instances", href: instances } },
      }}
    >
      <PageMessage>This instance does not exist in this team. It may have been removed.</PageMessage>
    </ListPage>
  );
}
