import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tenant Vision — Know who has paid, before you ask",
  description: "Rent, rooms and tenants for Tanzanian landlords. Record a payment at the door, issue a numbered receipt, and see every balance update itself.",
  icons: {
    icon: "/assets/logo_icon.png",
    apple: "/assets/logo_icon.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=IBM+Plex+Mono:wght@400;500;600&display=swap" rel="stylesheet" />
        <link rel="stylesheet" href="/assets/tv.css?v=20260916a" />
        <link rel="stylesheet" href="/assets/tv-site.css?v=20260916a" />
      </head>
      <body className="site antialiased">
        {children}
      </body>
    </html>
  );
}
