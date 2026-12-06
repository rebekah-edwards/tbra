"use client";

import { useRouter } from "next/navigation";
import { WrappedStory } from "@/components/wrapped/wrapped-story";

export function WrappedPage() {
  const router = useRouter();
  return <WrappedStory onClose={() => router.push("/")} />;
}
