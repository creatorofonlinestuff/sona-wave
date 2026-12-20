import { type HTMLAttributes } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

const badgeVariants = cva('sw-badge', {
  variants: {
    variant: {
      default: '',
      accent: 'sw-badge--accent',
      warm: 'sw-badge--warm',
      cool: 'sw-badge--cool',
      ok: 'sw-badge--ok',
      warn: 'sw-badge--warn',
      danger: 'sw-badge--danger',
      outline: 'sw-badge--outline',
    },
  },
  defaultVariants: {
    variant: 'default',
  },
});

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
