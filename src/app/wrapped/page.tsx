import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { WrappedPage } from "./wrapped-page";

export const metadata: Metadata = {
  title: "Your Wrapped | tbr*a",
  robots: { index: false, follow: false },
};

/** /wrapped — where the "Your Wrapped is here" notification lands on the web. */
export default async function Page() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/wrapped");
  return <WrappedPage />;
}
