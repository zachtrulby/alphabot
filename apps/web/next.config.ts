import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@alphabot/core-domain", "@alphabot/db", "@alphabot/quant", "@alphabot/venues"],
  /** CCXT is Node-only and pulls protobuf subpaths; do not bundle it with webpack. */
  serverExternalPackages: ["ccxt", "protobufjs"],
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: false },
};

export default nextConfig;
