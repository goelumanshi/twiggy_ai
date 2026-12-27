import type { Metadata } from "next";
import "./globals.css";
import { AuthProvider } from "@/components/AuthProvider";
import { AppShell } from "@/components/AppShell";
import { SparkleCursor } from "@/components/SparkleCursor";

export const metadata: Metadata = {
  title: "Twiggy Genie — AI-Powered Food Ordering via MCP",
  description:
    "Safe, budget-aware, diet- and allergen-enforced Indian food ordering powered by Genie and the Model Context Protocol (MCP).",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preload" as="image" href="/images/hero-feast.jpg" fetchPriority="high" />
      </head>
      <body className="font-sans">
        <AuthProvider>
          <AppShell>{children}</AppShell>
          <SparkleCursor />
        </AuthProvider>
      </body>
    </html>
  );
}
