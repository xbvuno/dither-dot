import { Suspense, lazy } from 'react';
import Spinner from './components/ui/Spinner';
import useImageStore from './stores/media/imageStore';

const EditorPage = lazy(() => import('./pages/EditorPage'));

export default function App() {
  const engineReady = useImageStore((s) => s.engineReady);

  return (
    <>
      <Suspense
        fallback={
          <div className='static-loader-container'>
            <Spinner />
          </div>
        }
      >
        <EditorPage />
      </Suspense>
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

