// VERCELFIX1-20261221: chi kem font PDF vao route email khi deploy Vercel.
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/api/email": [
      "./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf",
      "./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf",
      "./public/cityhouse-booking-logo.png",
    ],
  },
};

export default nextConfig;
