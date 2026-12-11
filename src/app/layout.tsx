import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// CampusRide's public production domain. The site is currently hosted on
// ZCode Sites at https://rundrive-vx7h.zai-ai.site (the platform-assigned
// URL; the hostname predates the CampusRide rename). The site is reached
// through a proxy chain whose internal hop carries a deployment hostname
// (*.fcapp.run) — deriving canonical/OG URLs from request headers would
// expose that internal hostname to crawlers. So the public domain is pinned
// here; only local development falls back to the request host. Deploying
// elsewhere (e.g. Vercel — see README) sets SITE_URL to the real public
// origin and every SEO tag follows.
const PUBLIC_ORIGIN =
  process.env.SITE_URL || "https://rundrive-vx7h.zai-ai.site";

export async function generateMetadata(): Promise<Metadata> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const local = host.startsWith("localhost") || host.startsWith("127.");
  const origin = local ? `http://${host}` : PUBLIC_ORIGIN;

  return {
    metadataBase: new URL(origin),
    title: "CampusRide | Student Transportation and Ride Booking Platform",
    description:
      "Discover CampusRide, a student-focused transportation platform designed to simplify campus mobility by connecting students with available drivers.",
    keywords: [
      "CampusRide",
      "CampusRide Nigeria",
      "student transportation platform",
      "student ride booking",
      "campus mobility",
      "campus rides",
      "ride hailing",
    ],
    authors: [{ name: "CampusRide" }],
    applicationName: "CampusRide",
    // PWA: makes CampusRide installable (Add to Home Screen / Install app).
    manifest: "/manifest.webmanifest",
    // The homepage is the one public page — explicitly indexable.
    robots: { index: true, follow: true },
    alternates: { canonical: "/" },
    other: {
      "google-site-verification": [
        "9Uzx0LurOhY2RdH3H4KJivTx4K7NLOhv4UUEm9naZUY",
        "EcyvFQMWhTvPT07Z-Haukk86nl-z8uAlEJVdg8Dj8UE",
      ],
    },
    icons: {
      icon: [
        { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
        { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
      apple: [{ url: "/icon-192.png", sizes: "192x192" }],
    },
    openGraph: {
      title: "CampusRide | Student Transportation and Ride Booking Platform",
      description:
        "Discover CampusRide, a student-focused transportation platform designed to simplify campus mobility by connecting students with available drivers.",
      siteName: "CampusRide",
      type: "website",
      url: "/",
      images: [
        {
          url: "/og.png",
          width: 1200,
          height: 630,
          alt: "CampusRide — Student Transportation and Ride Booking Platform",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: "CampusRide | Student Transportation and Ride Booking Platform",
      description:
        "Discover CampusRide, a student-focused transportation platform designed to simplify campus mobility by connecting students with available drivers.",
    },
  };
}

// JSON-LD structured data: describes CampusRide factually (what it is, its
// category and where it lives). No invented ratings, addresses, phone
// numbers or partnerships — only properties that are true of the app.
const structuredData = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "CampusRide",
  url: PUBLIC_ORIGIN,
  description:
    "A student-focused transportation platform designed to simplify campus mobility by connecting students with available drivers.",
  applicationCategory: "TravelApplication",
  operatingSystem: "Web browser",
  browserRequirements: "Requires JavaScript",
  inLanguage: "en",
  isAccessibleForFree: true,
  brand: {
    "@type": "Brand",
    name: "CampusRide",
    logo: `${PUBLIC_ORIGIN}/logo.png`,
  },
};

// PWA theme colour: colours the Android status bar / title bar in the
// installed app, matching the brand.
export const viewport: Viewport = {
  themeColor: "#12306b",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
        suppressHydrationWarning
      >
        <script
          type="application/ld+json"
          // Static, server-rendered JSON-LD — same for every request.
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
        {children}
        <Toaster />
      </body>
    </html>
  );
}
