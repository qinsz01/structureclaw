/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: 'export',
  turbopack: { root: import.meta.dirname },
}

export default nextConfig
