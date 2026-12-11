import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { ThemeProvider } from "next-themes";
import { sidebarScript } from "@/lib/sidebar";
import "./globals.css";

// Fonts are downloaded at build time and served by the app; browsers never contact Google.
// Inter for text, JetBrains Mono for commits and code (globals.css maps them to
// font-sans and font-mono).
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "Zillsh", template: "%s · Zillsh" },
  description: "Open-source, self-hosted Odoo hosting",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // next-themes sets the theme class on <html> before React hydrates.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${inter.variable} ${jetbrainsMono.variable} antialiased`}
    >
      <body>
        {/* The sidebar's collapsed state, from its cookie, before the first paint. */}
        <script dangerouslySetInnerHTML={{ __html: sidebarScript }} />
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
