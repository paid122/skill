import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "@fontsource/newsreader/400.css";
import "@fontsource/newsreader/400-italic.css";
import "@fontsource/newsreader/500.css";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Ledgr", template: "%s · Ledgr" },
  description: "Discipline over impulse. A private trading journal and performance review workspace.",
  applicationName: "Ledgr",
  // iPhone/iPad "Add to Home Screen": opens full screen with LEDGR's name and icon.
  appleWebApp: { capable: true, title: "LEDGR", statusBarStyle: "black-translucent" },
  // Listing icons here turns off Next's automatic icon links, so every icon is listed: the browser tab
  // (SVG where supported, PNG and .ico for Safari and older browsers) and the iPhone home screen.
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    shortcut: "/favicon.ico",
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#050505",
  width: "device-width",
  initialScale: 1,
  // Lets LEDGR use the whole screen around the notch and home bar; the bars pad themselves with safe-area insets.
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="midnight" data-site-theme="light" suppressHydrationWarning>
      <head>
        {/* Older iOS versions read this one (Next writes the newer mobile-web-app-capable). */}
        <meta name="apple-mobile-web-app-capable" content="yes" />
        {/* Apply the saved website theme before first paint (no flash). */}
        <script dangerouslySetInnerHTML={{ __html: `try{var t=localStorage.getItem("ledgr.siteTheme");if(t==="dark"||t==="light")document.documentElement.dataset.siteTheme=t}catch(e){}` }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
