import type { Metadata } from 'next'
import './globals.css'
import { Providers } from './providers'
import { GeistSans, GeistMono } from '@/lib/fonts'

export const metadata: Metadata = {
  title: 'StructureClaw — Engineering workspace',
  description: 'Conversations, structural models and analysis results from the StructureClaw kernel.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
    <body suppressHydrationWarning><Providers><div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-slate-50/95 text-foreground dark:bg-slate-950/95"><main className="w-full flex-1 min-h-0 overflow-y-auto">{children}</main></div></Providers></body>
  </html>
}
