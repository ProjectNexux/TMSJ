import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { getCurrentUser } from "@/lib/session";
import "./globals.css";

export const metadata: Metadata = {
  title: "Jamal Transport Admin",
  description: "Pilotage administratif, social, comptable et operationnel transport"
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const user = await getCurrentUser();

  return (
    <html lang="fr">
      <body>
        <AppShell userName={user?.full_name ?? null}>{children}</AppShell>
      </body>
    </html>
  );
}
