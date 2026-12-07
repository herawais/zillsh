import type { Metadata } from "next";
import { SetupForm } from "@/components/setup-form";

export const metadata: Metadata = { title: "Set up" };

// src/proxy.ts shows this page only while the API says setup is needed.
export default function SetupPage() {
  return <SetupForm />;
}
