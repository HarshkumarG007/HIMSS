import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CodeShape HIMS | Hospital Information Management System",
  description:
    "Evaluation MVP for connected hospital patient journey: registration, appointments, consultations, IPD admissions, bed allocation, billing, and discharge.",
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
