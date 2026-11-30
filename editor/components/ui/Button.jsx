import styles from './Button.module.css';

/**
 * Button
 * Standardized UI button primitive supporting active state, icon layout, and danger variant.
 */
export default function Button({
  variant = 'default',
  active = false,
  hasIcon = false,
  type = 'button',
  className = '',
  children,
  ref,
  ...rest
}) {
  const classes = [
    styles.btn,
    active && styles.active,
    hasIcon && styles.iconBtn,
    variant === 'danger' && styles.danger,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  if (rest.href) {
    return (
      <a ref={ref} className={classes} {...rest}>
        {children}
      </a>
    );
  }

  return (
    <button
      ref={ref}
      type={type}
      className={classes}
      data-selected={active ? 'true' : undefined}
      {...rest}
    >
      {children}
    </button>
  );
}
