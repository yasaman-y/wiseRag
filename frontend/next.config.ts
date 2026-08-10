import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Required for frontend/Dockerfile (standalone Node server)
  output: "standalone",
};

export default nextConfig;
