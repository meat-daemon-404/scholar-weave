import { createContext, useContext } from 'react';

export const Shelf = createContext({
  inline: true,
  drawer: false,
  open: () => {},
  close: () => {},
});
export function useShelf() {
  return useContext(Shelf);
}
