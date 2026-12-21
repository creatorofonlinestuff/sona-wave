import { ButtonHTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

export interface SwitchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> {
  checked: boolean;
  onCheckedChange?: (checked: boolean) => void;
  label?: string;
}

/** Accessible switch primitive (role="switch", aria-checked, keyboard). */
export function Switch({ checked, onCheckedChange, className, label, ...props }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-state={checked ? 'checked' : 'unchecked'}
      className={cn('sw-switch', className)}
      onClick={() => onCheckedChange?.(!checked)}
      {...props}
    >
      <span className="sw-switch-thumb" data-state={checked ? 'checked' : 'unchecked'} />
    </button>
  );
}
