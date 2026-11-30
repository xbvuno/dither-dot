import { Component } from 'react';
import Button from './Button';
import styles from './ErrorBoundary.module.css';

const CHUNK_ERROR_PATTERN = /dynamically imported module|Importing a module script failed|Failed to fetch|ChunkLoadError|Loading chunk/i;

function isChunkLoadError(error) {
  return CHUNK_ERROR_PATTERN.test(String(error?.message || error || ''));
}

/**
 * ErrorBoundary
 * Contains a render-time crash to the subtree that threw, instead of
 * unmounting the whole editor. `resetKey` clears the error when it changes
 * (e.g. the current page), so navigating away recovers automatically.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null, resetKey: props.resetKey };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  static getDerivedStateFromProps(props, state) {
    if (props.resetKey !== state.resetKey) {
      return { error: null, resetKey: props.resetKey };
    }
    return null;
  }

  componentDidCatch(error, info) {
    console.error(`[ErrorBoundary:${this.props.name || 'app'}]`, error, info?.componentStack);
  }

  handleRetry = () => {
    this.setState({ error: null });
  };

  handleReload = () => {
    window.location.reload();
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const chunkError = isChunkLoadError(error);
    const { compact = false } = this.props;

    return (
      <div className={`${styles.wrap} ${compact ? styles.compact : ''}`} role='alert'>
        <p className={styles.title}>{chunkError ? 'A NEW VERSION IS AVAILABLE' : 'SOMETHING WENT WRONG'}</p>
        <p className={styles.body}>
          {chunkError
            ? 'Part of the editor could not be loaded. Reload the page to get the latest version.'
            : 'This panel crashed. Your image and settings are still there.'}
        </p>
        {!chunkError && error?.message && <pre className={styles.detail}>{String(error.message)}</pre>}
        <div className={styles.actions}>
          {!chunkError && <Button onClick={this.handleRetry}>TRY AGAIN</Button>}
          <Button onClick={this.handleReload}>RELOAD</Button>
        </div>
      </div>
    );
  }
}
