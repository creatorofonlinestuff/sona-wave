import { ComponentProps, ReactNode } from 'react';
import * as SliderPrimitive from '@radix-ui/react-slider';
import { cn } from '../../lib/utils';

export function Slider({
  className,
  label,
  valueLabel,
  ...props
}: ComponentProps<typeof SliderPrimitive.Root> & {
  label?: ReactNode;
  valueLabel?: ReactNode;
}) {
  const { 'aria-label': ariaLabel, ...rootProps } = props;
  const thumbLabel = ariaLabel ?? (typeof label === 'string' ? label : 'Adjust value');
  return (
    <div className="sw-slider-row">
      {label || valueLabel ? (
        <div className="sw-slider-head">
          <span className="sw-slider-label">{label}</span>
          {valueLabel !== undefined ? <span className="sw-slider-val">{valueLabel}</span> : null}
        </div>
      ) : null}
      <SliderPrimitive.Root className={cn('sw-slider-root', className)} {...rootProps}>
        <SliderPrimitive.Track className="sw-slider-track">
          <SliderPrimitive.Range className="sw-slider-range" />
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb className="sw-slider-thumb" aria-label={thumbLabel} />
      </SliderPrimitive.Root>
    </div>
  );
}
