"use client";

import { useParams } from "next/navigation";
import { ListPage } from "@/components/kit/list-page";

// Here rather than under [instanceId]: a segment's not-found catches what its
// children throw, and the instance's layout is the one that finds it missing.
// A client component, as not-found pages get no params.
export default function InstanceNotFound() {
  const { teamId } = useParams<{ teamId: string }>();
  const instances = `/teams/${teamId}/instances`;
  return (
    <ListPage
      header={{
        breadcrumb: [{ label: "Instances", href: instances }, { label: "Instance" }],
        title: "Instance not found",
        meta: "This instance does not exist in this team. It may have been removed.",
        actions: { primary: { label: "Open the instances", href: instances } },
      }}
    >
      {null}
    </ListPage>
  );
}
