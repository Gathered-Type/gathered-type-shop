import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { actor, ShopError } from "@/server/auth";

export const metadata = {
  title: "UI SDK control gallery",
  robots: { index: false, follow: false },
};

export default async function Page() {
  if (process.env.APP_ENV === "production") notFound();
  try {
    await actor(await headers());
  } catch (error) {
    if (error instanceof ShopError && [401, 403].includes(error.status))
      notFound();
    throw error;
  }
  const { ControlGallery } = await import("./fixture");
  return <ControlGallery />;
}
