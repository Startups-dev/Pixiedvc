import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import {
  Inter,
  Geist_Mono,
} from "next/font/google";
import "./globals.css";
import Header from "@/components/header";
import SiteShell from "@/components/layout/SiteShell";
import AffiliateTracker from "@/components/affiliate/AffiliateTracker";
import VisitorTracker from "@/components/analytics/VisitorTracker";
import ReferralCapture from "@/components/referral/ReferralCapture";
import RecoveryRedirect from "@/components/auth/RecoveryRedirect";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
  weight: ["400", "500", "600"],
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://hannadvc.com"),
  title: "HannaDVC • Disney Magic Meets Boutique Tech",
  description:
    "Plan enchanted Disney Vacation Club getaways with luxe UX, points intelligence, and concierge storytelling.",
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon.png", type: "image/png", sizes: "512x512" },
    ],
    apple: [{ url: "/apple-icon.png", sizes: "180x180" }],
  },
  openGraph: {
    title: "HannaDVC • Disney Magic Meets Boutique Tech",
    description:
      "Discover resorts, optimize points, and craft storybook itineraries with the HannaDVC planning studio.",
    type: "website",
    images: [
      {
        url: "/images/hannadvc-og.png",
        width: 1200,
        height: 630,
        alt: "HannaDVC",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "HannaDVC • Disney Magic Meets Boutique Tech",
    description:
      "Discover resorts, optimize points, and craft storybook itineraries with the HannaDVC planning studio.",
    images: ["/images/hannadvc-og.png"],
  },
};

export const viewport: Viewport = {
  themeColor: "#0F2148",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        {/* Impact requires a value attribute for ownership verification. */}
        <meta
          name="impact-site-verification"
          {...{ value: "ba80d384-38ea-4248-b26e-cb0d201dca79" }}
        />
      </head>
      <body
        className={`${inter.variable} ${geistMono.variable} bg-surface text-ink antialiased`}
      >
        <SiteShell header={<Header />}>{children}</SiteShell>
        <Suspense fallback={null}>
          <AffiliateTracker />
        </Suspense>
        <Suspense fallback={null}>
          <VisitorTracker />
        </Suspense>
        <Suspense fallback={null}>
          <ReferralCapture />
        </Suspense>
        <Suspense fallback={null}>
          <RecoveryRedirect />
        </Suspense>
      </body>
    </html>
  );
}
