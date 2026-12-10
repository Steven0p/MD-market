/** Mouse or trackpad. On touch screens, do not focus a field by itself: the keyboard would cover the screen. */
export const finePointer = () => globalThis.matchMedia?.('(pointer: fine)').matches ?? true;
