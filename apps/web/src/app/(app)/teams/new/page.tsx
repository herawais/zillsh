import type { Metadata } from "next";
import { CreateTeamForm } from "@/components/create-team-form";

export const metadata: Metadata = { title: "Create team" };

export default function NewTeamPage() {
  return (
    <CreateTeamForm
      title="Create team"
      description="You become its owner, and can invite others to it."
    />
  );
}
