"use client";

import { useCallback, useEffect, useState } from "react";
import { Catalog, loadCatalog } from "./catalog";
import { explainRpcError, withTimeout } from "@/lib/rpc";

type CatalogState = {
  loading: boolean;
  catalog: Catalog | null;
  error: string | null;
  /** Re-read the catalog (e.g. from a retry button after an error). */
  reload: () => void;
};

/**
 * One shared read of the catalog per page. Kept as a hook rather than a context
 * because every surface that needs it is a whole route, not a widget.
 */
export function useCatalog(limit = 220): CatalogState {
  const [state, setState] = useState<Omit<CatalogState, "reload">>({ loading: true, catalog: null, error: null });
  const [nonce, setNonce] = useState(0);

  const reload = useCallback(() => {
    setState((current) => ({ ...current, loading: true, error: null }));
    setNonce((value) => value + 1);
  }, []);

  useEffect(() => {
    let live = true;
    withTimeout(loadCatalog(limit), 30_000, "Reading Base timed out. Retry in a moment.")
      .then((catalog) => {
        if (!live) return;
        setState({ loading: false, catalog, error: catalog.error });
      })
      .catch((err: unknown) => {
        if (!live) return;
        const message = explainRpcError(err);
        setState({ loading: false, catalog: null, error: message });
      });
    return () => {
      live = false;
    };
  }, [limit, nonce]);

  return { ...state, reload };
}
