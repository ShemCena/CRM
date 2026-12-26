import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { cookies } from "next/headers";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { ThemeProvider } from "@/components/shell/theme-provider";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "AutoApply CRM",
    template: "%s · AutoApply CRM",
  },
  description: "Multi-tenant B2B sales workspace",
};

export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  await connection();
  const cookieStore = await cookies();
  const themeCookie = cookieStore.get("autoapply-theme")?.value;
  const htmlClass =
    themeCookie === "dark" ? `${inter.variable} dark` : inter.variable;

  return (
    <html lang="en" className={htmlClass} suppressHydrationWarning>
      <body className="min-h-screen bg-canvas font-sans text-text-primary antialiased">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
