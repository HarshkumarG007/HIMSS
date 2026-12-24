import type { Metadata } from "next";
import { headers } from "next/headers";
import { ServiceWorkerRegistrar } from "@/components/ServiceWorkerRegistrar";
import "./globals.css";

// Force dynamic rendering so Next.js injects the per-request CSP nonce
// from src/proxy.ts onto framework hydration scripts.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "HIMSS Portal | Hospital Information & Management System",
  description:
    "Full-stack Hospital Information Management System with role-based access, UHID registration, OPD scheduling, consultations, IPD bed allocation, integer-paise billing, and audited discharge workflows.",
  manifest: "/manifest.webmanifest",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  await headers();
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <ServiceWorkerRegistrar />
        {children}
      </body>
    </html>
  );
}
