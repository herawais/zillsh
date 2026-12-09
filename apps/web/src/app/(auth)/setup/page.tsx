import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { Setup } from "@/components/setup-form";
import { serverApi } from "@/lib/api/client";

// no-referrer: the token in this page's address never reaches another site.
export const metadata: Metadata = { title: "Set up", referrer: "no-referrer" };

// src/proxy.ts shows this page only while the API says setup is needed.
export default function SetupPage({ searchParams }: PageProps<"/setup">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <SetupLink searchParams={searchParams} />
    </Suspense>
  );
}

/** Opens the form only for a setup token the API accepts. */
async function SetupLink({ searchParams }: Pick<PageProps<"/setup">, "searchParams">) {
  const { token } = await searchParams;
  if (typeof token !== "string" || !token) return <Setup tokenValid={false} />;

  const { data } = await serverApi((await cookies()).toString())
    .GET("/setup", { params: { query: { token } } })
    .catch(() => ({ data: undefined }));
  if (data?.needed === false) redirect("/login");
  // Unknown while the API is down: the form then reports the error on submit.
  return <Setup token={token} tokenValid={data?.tokenValid ?? true} />;
}
