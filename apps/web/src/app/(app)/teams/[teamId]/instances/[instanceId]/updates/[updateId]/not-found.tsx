"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

// Inside the instance's record, whose header and tabs stay: only the update is missing.
export default function UpdateNotFound() {
  const { teamId, instanceId } = useParams<{ teamId: string; instanceId: string }>();
  return (
    <p className="text-muted-foreground">
      This update does not exist on this instance.{" "}
      <Link href={`/teams/${teamId}/instances/${instanceId}/updates`} className="font-semibold text-primary hover:underline">
        Open its updates
      </Link>
    </p>
  );
}
