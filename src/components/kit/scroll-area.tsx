import { HTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

/**
 * Keyboard-focusable scroll region with a styled scrollbar. Used by the
 * harmonic radio drawer and stem list.
 */
export function ScrollArea({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div tabIndex={0} className={cn('sw-scroll-area', className)} {...props} />;
}
