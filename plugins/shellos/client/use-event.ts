import { useCallback, useRef } from "react";

// Keep registrations stable while reading the latest tab and connection state.
export function useEvent<Args extends unknown[], Result>(fn: (...args: Args) => Result) {
  const current = useRef(fn);
  current.current = fn;
  return useCallback((...args: Args) => current.current(...args), []);
}
