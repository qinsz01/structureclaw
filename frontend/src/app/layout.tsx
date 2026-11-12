import type { Metadata } from 'next'
import './globals.css'
import './workspace.css'
import { Providers } from './providers'
import { GeistSans, GeistMono } from '@/lib/fonts'

export const metadata: Metadata = {
  title: 'StructureClaw — Engineering workspace',
  description: 'Conversations, structural models and analysis results from the StructureClaw kernel.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
    <body><Providers>{children}</Providers></body>
  </html>
}
