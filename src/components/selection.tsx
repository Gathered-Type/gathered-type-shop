"use client";
import { createContext, useContext, useEffect, useState } from "react";
import type { CartItem, Locale } from "@/domain/types";
import {
  defaultStorefrontSettings,
  selectionWords,
  type SelectionMode,
} from "@/domain/storefront";
import { loadCart } from "./selection-store";
const SelectionContext = createContext<{
  mode: SelectionMode;
  items: CartItem[];
}>({ mode: defaultStorefrontSettings.selectionMode, items: [] });
export function SelectionProvider({
  mode,
  children,
}: {
  mode: SelectionMode;
  children: React.ReactNode;
}) {
  const [items, setItems] = useState<CartItem[]>([]);
  useEffect(() => {
    const update = () => setItems(loadCart());
    update();
    window.addEventListener("cart-changed", update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener("cart-changed", update);
      window.removeEventListener("storage", update);
    };
  }, []);
  return (
    <SelectionContext.Provider value={{ mode, items }}>
      {children}
    </SelectionContext.Provider>
  );
}
export function useSelection(locale: Locale) {
  const state = useContext(SelectionContext);
  return { ...state, copy: selectionWords(locale, state.mode) };
}
