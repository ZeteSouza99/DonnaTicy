"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type Loader = (signal: AbortSignal) => Promise<void>;

/** Carrega a consulta atual e invalida a anterior ao trocar filtros ou recarregar. */
export function useRemoteLoad(load: Loader) {
  const current = useRef<AbortController | null>(null);
  const [completed, setCompleted] = useState<{ load: Loader } | null>(null);
  const run = useCallback(() => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    return load(controller.signal).finally(() => {
      if (!controller.signal.aborted) setCompleted({ load });
    });
  }, [load]);
  useEffect(() => {
    void run();
    return () => current.current?.abort();
  }, [run]);
  const refresh = useCallback((silent = false) => {
    if (!silent) setCompleted(null);
    return run();
  }, [run]);
  return { loading: completed?.load !== load, refresh };
}
