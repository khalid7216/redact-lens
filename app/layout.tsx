import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Report Sanitizer",
  description: "Client-side bug bounty report sanitizer",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className="h-screen overflow-hidden antialiased"
    >
      <body
        suppressHydrationWarning
        className="h-screen overflow-hidden bg-[var(--bg)] text-[var(--text)]"
      >
        {children}
      </body>
    </html>
  );
}
