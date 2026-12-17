/**
 * AbortSignal linking helper (RFC-001 §9.2).
 *
 * Does NOT rely on `AbortSignal.any()` because availability differs between WebView2
 * and older WebKitGTK builds. Zero listener leaks when either signal aborts or `unlink()` runs.
 */
export function linkSignal(parent: AbortSignal, child: AbortController): () => void {
  if (parent.aborted) {
    if (!child.signal.aborted) {
      child.abort(parent.reason);
    }
    return () => {};
  }
  if (child.signal.aborted) {
    return () => {};
  }

  let unlinked = false;
  const onParentAbort = () => {
    if (!unlinked && !child.signal.aborted) {
      child.abort(parent.reason);
    }
  };
  const onChildAbort = () => {
    if (!unlinked) {
      unlinked = true;
      parent.removeEventListener("abort", onParentAbort);
    }
  };

  parent.addEventListener("abort", onParentAbort, { once: true });
  child.signal.addEventListener("abort", onChildAbort, { once: true });

  return () => {
    if (!unlinked) {
      unlinked = true;
      parent.removeEventListener("abort", onParentAbort);
      child.signal.removeEventListener("abort", onChildAbort);
    }
  };
}
