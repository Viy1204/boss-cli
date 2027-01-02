import type { Metadata } from 'next'
import { AUTHOR_NAME, AUTHOR_URL, SITE_URL, TWITTER_CREATOR } from '@/lib/site'
import './globals.css'

const siteUrl = SITE_URL
const title = 'boss-cli — Boss直聘自动化招聘工具'
const description =
  '专为 HR 和招聘团队打造的开源命令行工具。自动化候选人管理、批量发送消息、智能筛选简历，大幅提升招聘效率。支持 AI Agent 集成，一行命令搞定重复操作。'

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: title,
    template: '%s | boss-cli',
  },
  description,
  keywords: [
    'Boss直聘',
    'Boss直聘自动化',
    'HR工具',
    '招聘自动化',
    '候选人管理',
    '简历筛选',
    '批量发送消息',
    'boss-cli',
    '招聘命令行工具',
    'AI招聘助手',
    '开源招聘工具',
    'HR效率工具',
  ],
  authors: [{ name: AUTHOR_NAME, url: AUTHOR_URL }],
  creator: AUTHOR_NAME,
  publisher: 'boss-cli',
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true },
  },
  alternates: {
    canonical: siteUrl,
  },
  openGraph: {
    type: 'website',
    url: siteUrl,
    siteName: 'boss-cli',
    title,
    description,
    locale: 'zh_CN',
  },
  twitter: {
    card: 'summary',
    title,
    description,
    creator: TWITTER_CREATOR,
  },
  icons: {
    icon: '/icon.svg',
    shortcut: '/icon.svg',
  },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-[60] focus:rounded-md focus:bg-teal-500 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-slate-950 focus:shadow-lg"
        >
          跳转到主要内容
        </a>
        {children}
      </body>
    </html>
  )
}
