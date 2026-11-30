import styles from './ControlSection.module.css';

/**
 * ControlSection
 * Standardized vertical control block with optional uppercase section label.
 */
export default function ControlSection({ label, className = '', children }) {
  return (
    <div className={className ? `${styles.section} ${className}` : styles.section}>
      {label && <p className={styles.label}>{label}</p>}
      {children}
    </div>
  );
}

/**
 * ControlRow
 * Horizontal flex row for aligning controls and action groups.
 */
export function ControlRow({ className = '', children }) {
  return (
    <div className={className ? `${styles.row} ${className}` : styles.row}>
      {children}
    </div>
  );
}

/**
 * ControlGroup
 * Wrapping flex group for related buttons or inline controls.
 */
export function ControlGroup({ className = '', children, ...rest }) {
  return (
    <div className={className ? `${styles.group} ${className}` : styles.group} {...rest}>
      {children}
    </div>
  );
}

/**
 * ControlLabel
 * Standardized uppercase label for inline control rows.
 */
export function ControlLabel({ className = '', children }) {
  return (
    <span className={className ? `${styles.label} ${className}` : styles.label}>
      {children}
    </span>
  );
}
