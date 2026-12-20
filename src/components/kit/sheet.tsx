import { ComponentProps, HTMLAttributes, forwardRef } from 'react';
import * as SheetPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';

export const Sheet = SheetPrimitive.Root;
export const SheetTrigger = SheetPrimitive.Trigger;
export const SheetClose = SheetPrimitive.Close;

export const SheetOverlay = forwardRef<
  HTMLDivElement,
  ComponentProps<typeof SheetPrimitive.Overlay>
>(function SheetOverlay({ className, ...props }, ref) {
  return <SheetPrimitive.Overlay ref={ref} className={cn('sw-sheet-overlay', className)} {...props} />;
});

export function SheetContent({
  className,
  side = 'right',
  children,
  ...props
}: ComponentProps<typeof SheetPrimitive.Content> & {
  side?: 'right' | 'left' | 'bottom';
}) {
  return (
    <SheetPrimitive.Portal>
      <SheetOverlay />
      <SheetPrimitive.Content
        className={cn('sw-sheet-content', `sw-sheet-content--${side}`, className)}
        {...props}
      >
        {children}
        <SheetPrimitive.Close className="sw-sheet-close" aria-label="Close panel">
          <X size={15} />
        </SheetPrimitive.Close>
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  );
}

export function SheetHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('sw-sheet-header', className)} {...props} />;
}

export function SheetTitle({ className, ...props }: ComponentProps<typeof SheetPrimitive.Title>) {
  return <SheetPrimitive.Title className={cn('sw-sheet-title', className)} {...props} />;
}

export function SheetDescription({
  className,
  ...props
}: ComponentProps<typeof SheetPrimitive.Description>) {
  return <SheetPrimitive.Description className={cn('sw-sheet-description', className)} {...props} />;
}

export function SheetBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('sw-sheet-body', className)} {...props} />;
}

export function SheetFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('sw-sheet-footer', className)} {...props} />;
}
