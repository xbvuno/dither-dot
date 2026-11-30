import styles from './TextInput.module.css';

/**
 * TextInput
 * Standardized monospace text input primitive with optional inline suffix.
 */
export default function TextInput({
  type = 'text',
  spellCheck = false,
  suffix,
  className = '',
  ref,
  ...rest
}) {
  const inputEl = (
    <input
      ref={ref}
      type={type}
      spellCheck={spellCheck}
      className={className ? `${styles.input} ${className}` : styles.input}
      {...rest}
    />
  );

  if (!suffix) return inputEl;

  return (
    <div className={styles.field}>
      {inputEl}
      <span className={styles.suffix} aria-hidden="true">{suffix}</span>
    </div>
  );
}
