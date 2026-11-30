import styles from './Toggle.module.css';

/**
 * Toggle
 * Pure brutalist switch primitive without inline text.
 */
export default function Toggle({
  value = false,
  onChange,
  disabled = false,
  className = '',
  ariaLabel,
}) {
  const checked = Boolean(value);

  const handleClick = () => {
    if (!disabled && onChange) {
      onChange(!checked);
    }
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      data-checked={checked ? 'true' : undefined}
      className={className ? `${styles.toggle} ${className}` : styles.toggle}
      onClick={handleClick}
    >
      <span className={styles.track} aria-hidden="true">
        <span className={styles.thumb} />
      </span>
    </button>
  );
}
