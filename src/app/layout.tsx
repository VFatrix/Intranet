import type { Metadata, Viewport } from "next";
import "./globals.css";
import { DemoBanner } from "@/components/demo-banner";

export const metadata: Metadata = {
  title: "Avemel Intranet",
  description: "Avemel internal staff app — attendance, leave, documents, loans and announcements.",
  appleWebApp: { capable: true, title: "Avemel", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0f766e",
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">
        <DemoBanner />
        {children}
      </body>
    </html>
  );
}
