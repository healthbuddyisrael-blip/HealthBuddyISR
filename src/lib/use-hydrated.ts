"use client";
import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

// False in the server-rendered HTML and until React hydrates. Forms that save
// through onSubmit keep their submit buttons disabled until then: a click
// before hydration would natively submit the form, reload the page and lose
// what the user typed.
export function useHydrated() {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
