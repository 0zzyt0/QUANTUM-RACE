import type { ButtonHTMLAttributes, ComponentType, ReactNode } from 'react';

export type SuitButtonVariant = 'default' | 'primary' | 'danger';

export interface SuitButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: SuitButtonVariant;
  active?: boolean;
}

export function SuitButton({
  variant = 'default',
  active = false,
  className = '',
  type = 'button',
  ...rest
}: SuitButtonProps) {
  const classes = [
    'suit-btn',
    variant !== 'default' ? `suit-btn-${variant}` : '',
    active ? 'is-active' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return <button type={type} className={classes} {...rest} />;
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ComponentType<{ size?: number; 'aria-hidden'?: boolean }>;
}

export interface SegmentedControlProps<T extends string> {
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
}

/** Accessible radiogroup switch styled as a cockpit toggle strip. */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: SegmentedControlProps<T>) {
  return (
    <div className="suit-segmented" role="radiogroup" aria-label={ariaLabel}>
      {options.map((opt) => {
        const Icon = opt.icon;
        const checked = opt.value === value;
        return (
          <SuitButton
            key={opt.value}
            role="radio"
            aria-checked={checked}
            active={checked}
            onClick={() => onChange(opt.value)}
          >
            {Icon && <Icon size={15} aria-hidden />}
            {opt.label}
          </SuitButton>
        );
      })}
    </div>
  );
}
