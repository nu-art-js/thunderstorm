import type {MouseEvent} from 'react';

/**
 * Keeps a click in the content of a dialog from reaching the overlay, which would close the dialog.
 * It does not cancel the click, so links, form fields and the browser's own menu work.
 */
export const keepInsideDialog = (event: MouseEvent) => event.stopPropagation();
