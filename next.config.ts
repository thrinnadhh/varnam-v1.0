import type { NextConfig } from "next";

const mediaBase = process.env.NEXT_PUBLIC_MEDIA_BASE_URL;
const remotePatterns: NonNullable<NextConfig["images"]>["remotePatterns"] = [
  { protocol: "https", hostname: "**.r2.dev" },
  { protocol: "https", hostname: "**.r2.cloudflarestorage.com" },
  { protocol: "https", hostname: "images.unsplash.com" },
];

if (mediaBase) {
  try {
    const parsed = new URL(mediaBase);
    remotePatterns.push({
      protocol: parsed.protocol.replace(":", "") as "https" | "http",
      hostname: parsed.hostname,
    });
  } catch {
    // ignore invalid URL during build
  }
}

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
    remotePatterns,
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "8mb",
    },
  },
};

export default nextConfig;
