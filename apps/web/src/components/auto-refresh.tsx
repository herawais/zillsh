"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Renders the page anew every `every` milliseconds while it is mounted. */
export function AutoRefresh({ every }: { every: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), every);
    return () => clearInterval(timer);
  }, [router, every]);
  return null;
}
