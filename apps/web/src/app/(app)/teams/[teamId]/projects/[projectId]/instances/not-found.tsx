"use client";

import { useParams } from "next/navigation";
import { ListPage } from "@/components/kit/list-page";

// Here rather than under [instanceId]: a segment's not-found catches what its
// children throw, and the instance's layout is the one that finds it missing.
// A client component, as not-found pages get no params.
export default function InstanceNotFound() {
  const { teamId, projectId } = useParams<{ teamId: string; projectId: string }>();
  const project = `/teams/${teamId}/projects/${projectId}`;
  return (
    <ListPage
      header={{
        breadcrumb: [{ label: "Projects", href: `/teams/${teamId}/projects` }, { label: "Instance" }],
        title: "Instance not found",
        meta: "This instance does not exist in this project. It may have been removed.",
        actions: { primary: { label: "Open the project", href: project } },
      }}
    >
      {null}
    </ListPage>
  );
}
