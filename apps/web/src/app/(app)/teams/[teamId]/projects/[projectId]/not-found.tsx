"use client";

import { useParams } from "next/navigation";
import { ListPage } from "@/components/kit/list-page";

// A project, or one of its builds, that is not in this team: the same page for
// both, so it does not tell which exist.
export default function ProjectNotFound() {
  const { teamId } = useParams<{ teamId: string }>();
  const projects = `/teams/${teamId}/projects`;
  return (
    <ListPage
      header={{
        breadcrumb: [{ label: "Projects", href: projects }, { label: "Not found" }],
        title: "Project not found",
        meta: "This project or build does not exist in this team.",
        actions: { primary: { label: "Go to projects", href: projects } },
      }}
    >
      {null}
    </ListPage>
  );
}
