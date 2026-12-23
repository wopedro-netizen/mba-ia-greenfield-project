import type { Metadata } from "next";

import { SessionProvider } from "@/components/auth/session-provider";
import { getSession } from "@/lib/auth/session";
import "./globals.css";

export const metadata: Metadata = {
  title: "StreamTube",
  description: "Video sharing platform",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getSession();

  return (
    <html lang="en" className="h-full antialiased font-sans">
      <body className="min-h-full flex flex-col font-sans">
        <SessionProvider
          initialSession={{
            userId: session.userId ?? "",
            email: session.email ?? "",
            channelSlug: session.channelSlug ?? "",
            isLoggedIn: session.isLoggedIn ?? false,
          }}
        >
          {children}
        </SessionProvider>
      </body>
    </html>
  );
}
