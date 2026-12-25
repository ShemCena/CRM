import { connection } from "next/server";
import type { ReactNode } from "react";

export const dynamic = "force-dynamic";

export default async function AuthLayout({
  children,
}: {
  children: ReactNode;
}) {
  await connection();
  return <>{children}</>;
}
