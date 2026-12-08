import type { Metadata } from "next";

export const metadata: Metadata = { title: "Activity" };

// TODO(T-044): the project's feed, once ActivityFeed is on main:
//   <ActivityFeed teamId={teamId} projectId={projectId} />
export default function ActivityPage() {
  return <p className="text-muted-foreground">The project&apos;s activity appears here.</p>;
}
