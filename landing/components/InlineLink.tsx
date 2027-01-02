import type { ComponentPropsWithoutRef } from 'react'

export type InlineLinkProps = ComponentPropsWithoutRef<'a'>

export default function InlineLink({
  className = '',
  ...props
}: InlineLinkProps) {
  return (
    <a
      className={`underline underline-offset-[0.15em] text-link-inline hover:text-link-inline-hover transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${className}`.trim()}
      {...props}
    />
  )
}
