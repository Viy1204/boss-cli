'use client'

import { useEffect, useRef, useState } from 'react'

type CopyCommandButtonProps = {
  command: string
  children?: React.ReactNode
  ariaLabel?: string
  className?: string
  variant?: 'inline' | 'primary'
}

export default function CopyCommandButton({
  command,
  children,
  ariaLabel,
  className,
  variant = 'inline',
}: CopyCommandButtonProps) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
      }
    }
  }, [])

  async function handleCopy() {
    if (!navigator.clipboard?.writeText) return
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
      if (timerRef.current) {
        clearTimeout(timerRef.current)
      }
      timerRef.current = setTimeout(() => {
        setCopied(false)
      }, 2000)
    } catch (error) {
      console.error('Failed to copy command:', error)
      setCopied(false)
    }
  }

  const icon = copied ? (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 shrink-0 fill-none stroke-current stroke-2">
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 shrink-0 fill-none stroke-current stroke-2">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  )

  if (variant === 'primary') {
    return (
      <button
        type="button"
        onClick={handleCopy}
        aria-label={ariaLabel ?? `复制命令：${command}`}
        className={
          className ??
          'inline-flex items-center gap-2.5 px-5 py-2.5 bg-teal-500 hover:bg-teal-600 text-white text-sm font-semibold rounded-md transition-colors cursor-pointer max-w-full'
        }
      >
        <span className="font-mono break-all text-left">{children ?? command}</span>
        <span className="inline-flex items-center gap-1 shrink-0 rounded bg-slate-950/20 px-2 py-0.5 text-xs font-medium">
          {icon}
          <span>{copied ? '已复制' : '复制'}</span>
        </span>
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={ariaLabel ?? `复制命令：${command}`}
      className={
        className ??
        `inline-flex items-center gap-1 shrink-0 rounded px-2 py-1 text-xs font-sans transition-colors cursor-pointer border ${
          copied
            ? 'border-teal-500/50 bg-teal-500/10 text-teal-400'
            : 'border-slate-700 bg-slate-800/80 text-slate-400 hover:text-white hover:border-slate-600'
        }`
      }
    >
      {icon}
      <span>{copied ? '已复制' : '复制'}</span>
    </button>
  )
}
