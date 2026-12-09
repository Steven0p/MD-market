import { uuidv7 } from 'uuidv7';

/** Time-ordered UUIDs created on the device (SPEC §4): safe to merge from many registers. */
export const newId = (): string => uuidv7();
