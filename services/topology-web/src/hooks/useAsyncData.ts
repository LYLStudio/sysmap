import { useCallback, useEffect, useState } from 'react';

export type RequestStatus = 'loading' | 'error' | 'success';

export interface AsyncData<T> {
  data: T | undefined;
  status: RequestStatus;
  error: Error | undefined;
  retry: () => void;
}

export function useAsyncData<T>(loader: () => Promise<T>): AsyncData<T> {
  const [result, setResult] = useState<{
    data: T | undefined;
    status: RequestStatus;
    error: Error | undefined;
  }>({ data: undefined, status: 'loading', error: undefined });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setResult({ data: undefined, status: 'loading', error: undefined });
    loader()
      .then((data) => {
        if (!cancelled) setResult({ data, status: 'success', error: undefined });
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          const error = cause instanceof Error ? cause : new Error('The request failed.');
          setResult({ data: undefined, status: 'error', error });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, loader]);

  return { ...result, retry: useCallback(() => setAttempt((value) => value + 1), []) };
}
