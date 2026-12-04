/**
 * The system's dialogs: Foundry's DialogV2, in the system's dark windows
 * (the `dl-dialog` theme in src/scss/components/_dialogs.scss) and a little
 * wider than Foundry's 400px. Same options as DialogV2.wait / confirm; extra
 * classes and a width given are kept.
 */

const { DialogV2 } = foundry.applications.api;

/** How wide a dialog is unless told otherwise. */
export const DIALOG_WIDTH = 520;

/** The options with the theme's classes and the width. */
export function themed(options = {}) {
  const classes = new Set(['dogmaliter', 'dl-dialog', ...(options.classes ?? [])]);
  return {
    ...options,
    classes: [...classes],
    position: { width: DIALOG_WIDTH, ...(options.position ?? {}) },
  };
}

/** DialogV2.wait, themed. */
export function wait(options) {
  return DialogV2.wait(themed(options));
}

/** DialogV2.confirm, themed. */
export function confirm(options) {
  return DialogV2.confirm(themed(options));
}

/** DialogV2.prompt, themed. */
export function prompt(options) {
  return DialogV2.prompt(themed(options));
}
