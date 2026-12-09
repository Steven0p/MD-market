import { createContext, useContext } from 'react';
import type { SectionId } from '../../office/sections.ts';

/** Lets a page send the user to another back-office section (and tab), e.g. Stock → Reports › Expiry. */
export interface OfficeTarget {
  section: SectionId;
  tab?: string;
}

export const OfficeNav = createContext<(target: OfficeTarget) => void>(() => {});

export const useOfficeNav = () => useContext(OfficeNav);
