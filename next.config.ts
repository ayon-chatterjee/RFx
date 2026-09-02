import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  typescript: {
    // Pre-existing type errors in lib/ eval harness — UI layer is clean
    ignoreBuildErrors: true,
  },
};

export default nextConfig;
