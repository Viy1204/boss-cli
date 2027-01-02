import type { ComponentPropsWithoutRef } from 'react'

export type ActionLinkVariant = 'primary' | 'secondary'
export type ActionLinkSize = 'sm' | 'md'

export type ActionLinkProps = ComponentPropsWithoutRef<'a'> & {
  variant?: ActionLinkVariant
  size?: ActionLinkSize
}

const variantClasses: Record<ActionLinkVariant, string> = {
  primary:
    'bg-action-primary hover:bg-action-primary-hover text-action-primary-fg font-semibold',
  secondary:
    'bg-action-secondary hover:bg-action-secondary-hover text-action-secondary-fg border border-action-secondary-border hover:border-action-secondary-border-hover font-medium',
}

const sizeClasses: Record<ActionLinkSize, string> = {
  sm: 'px-4 py-1.5',
  md: 'px-6 py-2.5',
}

export default function ActionLink({
  variant = 'primary',
  size = 'md',
  className = '',
  ...props
}: ActionLinkProps) {
  return (
    <a
      className={`inline-flex items-center justify-center rounded-md text-sm no-underline transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${sizeClasses[size]} ${variantClasses[variant]} ${className}`.trim()}
      {...props}
    />
  )
}
