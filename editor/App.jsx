import { Suspense, lazy } from 'react';
import Spinner from './components/ui/Spinner';
import ErrorBoundary from './components/ui/ErrorBoundary';
import useImageStore from './stores/media/imageStore';

const EditorPage = lazy(() => import('./pages/EditorPage'));

export default function App() {
  const engineReady = useImageStore((s) => s.engineReady);

  return (
    <>
      <ErrorBoundary name='app'>
        <Suspense
          fallback={
            <div className='static-loader-container'>
              <Spinner />
            </div>
          }
        >
          <EditorPage />
        </Suspense>
      </ErrorBoundary>
      {!engineReady && (
        <div
          className='static-loader-container'
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 99999,
          }}
        >
          <Spinner />
        </div>
      )}
    </>
  );
}

