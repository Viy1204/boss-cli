'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import ActionLink from '@/components/ActionLink'

const navItems = [
  { href: '/#features', label: '功能' },
  { href: '/#examples', label: '示例' },
  { href: '/#faq', label: '常见问题' },
  { href: '/blog', label: '博客' },
]

export default function Navbar() {
  const [menuOpen, setMenuOpen] = useState(false)
  const toggleButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!menuOpen) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
        toggleButtonRef.current?.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [menuOpen])

  return (
    <header className="fixed top-0 left-0 right-0 z-50 bg-slate-950/90 backdrop-blur-md border-b border-slate-800">
      <div className="px-4 md:px-6">
        <div className="max-w-6xl mx-auto h-16 flex items-center justify-between gap-2">
          <Link
            href="/"
            onClick={() => setMenuOpen(false)}
            className="no-underline inline-flex shrink-0 items-center rounded px-1 -ml-1 font-bold text-lg tracking-tight transition-opacity hover:opacity-85"
          >
            <span className="text-teal-500">boss</span>
            <span className="text-white">-cli</span>
          </Link>

          <nav aria-label="主导航" className="hidden md:flex items-center gap-8">
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="no-underline text-slate-400 hover:text-white text-sm transition-colors"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2 sm:gap-4">
            <a
              href="https://github.com/Viy1204/boss-cli"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GitHub"
              title="GitHub"
              className="no-underline inline-flex h-8 w-8 items-center justify-center rounded text-slate-400 transition-colors hover:text-white"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5 fill-current">
                <path d="M12 1.5a10.5 10.5 0 0 0-3.32 20.46c.52.1.71-.22.71-.5v-1.78c-2.9.63-3.51-1.23-3.51-1.23-.47-1.2-1.16-1.52-1.16-1.52-.95-.64.07-.63.07-.63 1.06.08 1.61 1.09 1.61 1.09.93 1.6 2.44 1.14 3.03.87.1-.68.36-1.14.65-1.4-2.32-.26-4.75-1.16-4.75-5.17 0-1.14.4-2.08 1.09-2.82-.11-.27-.47-1.35.1-2.81 0 0 .88-.28 2.9 1.08a9.99 9.99 0 0 1 5.29 0c2.02-1.36 2.9-1.08 2.9-1.08.57 1.46.21 2.54.1 2.81.68.74 1.09 1.68 1.09 2.82 0 4.02-2.44 4.9-4.77 5.16.37.32.7.93.7 1.88v2.8c0 .28.18.61.72.5A10.5 10.5 0 0 0 12 1.5Z" />
              </svg>
            </a>
            <ActionLink
              href="https://www.npmjs.com/package/@viyzhu/boss-cli-fork"
              target="_blank"
              rel="noopener noreferrer"
              variant="primary"
              size="sm"
              className="whitespace-nowrap"
            >
              立即安装
            </ActionLink>
            <button
              ref={toggleButtonRef}
              type="button"
              aria-expanded={menuOpen}
              aria-controls="mobile-nav-menu"
              aria-label={menuOpen ? '关闭菜单' : '打开菜单'}
              onClick={() => setMenuOpen((prev) => !prev)}
              className="md:hidden inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-200 hover:text-white hover:bg-slate-800/70 transition-colors"
            >
              {menuOpen ? (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  aria-hidden="true"
                  className="h-5 w-5"
                >
                  <path d="M6 18L18 6M6 6l12 12" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  aria-hidden="true"
                  className="h-5 w-5"
                >
                  <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </div>

      {menuOpen && (
        <nav
          id="mobile-nav-menu"
          aria-label="主导航"
          className="md:hidden border-t border-slate-800 bg-slate-950/95"
        >
          <div className="max-w-6xl mx-auto px-4 py-3 flex flex-col space-y-1">
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMenuOpen(false)}
                className="no-underline block px-3 py-2.5 rounded-md text-sm font-medium text-slate-200 hover:text-teal-400 hover:bg-slate-800/60 transition-colors"
              >
                {item.label}
              </Link>
            ))}
          </div>
        </nav>
      )}
    </header>
  )
}
