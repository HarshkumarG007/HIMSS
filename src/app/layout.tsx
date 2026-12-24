import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { ServiceWorkerRegistrar } from "@/components/ServiceWorkerRegistrar";
import { DemoWatermark } from "@/components/reality/DemoWatermark";
import { RealityRibbon } from "@/components/reality/RealityRibbon";
import { APP_BRAND_NAME, APP_SHORT_BRAND, NON_AFFILIATION_NOTICE } from "@/lib/reality/demo-enforcement";
import "./globals.css";

// Force dynamic rendering so Next.js injects the per-request CSP nonce
// from src/proxy.ts onto framework hydration scripts.
export const dynamic = "force-dynamic";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0f766e",
};

export const metadata: Metadata = {
  title: `${APP_BRAND_NAME} | Unvalidated Hospital Software Prototype`,
  description: `Synthetic-data hospital software demonstration prototype (REALITY FIRST). ${NON_AFFILIATION_NOTICE}`,
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false },
  },
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: APP_SHORT_BRAND,
    statusBarStyle: "default",
  },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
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
        <DemoWatermark />
        <RealityRibbon />
        {children}
      </body>
    </html>
  );
}
