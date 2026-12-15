import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HIMSS Portal | Hospital Information & Management System",
  description:
    "Full-stack Hospital Information Management System with role-based access, UHID registration, OPD scheduling, consultations, IPD bed allocation, integer-paise billing, and audited discharge workflows.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
