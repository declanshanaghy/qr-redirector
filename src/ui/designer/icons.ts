// Line icons for actions that are shown without a label. Each is drawn on a
// 24 unit grid in the current text colour. An icon is decoration: the button
// that holds it carries the name, as its aria-label and its tooltip.

const PATHS = {
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"></path><path d="m13.5 6.5 4 4"></path>',
  download: '<path d="M12 4v11"></path><path d="m7 11 5 5 5-5"></path><path d="M5 20h14"></path>',
  delete:
    '<path d="M4 7h16"></path><path d="M9 7V4h6v3"></path><path d="M6 7l1 13h10l1-13"></path><path d="M10 11v6"></path><path d="M14 11v6"></path>',
} as const;

export type IconName = keyof typeof PATHS;

/** The icon as an element to put inside a button. */
export function icon(name: IconName): Element {
  const holder = document.createElement("span");
  holder.className = "icon";
  holder.innerHTML = `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${PATHS[name]}</svg>`;
  return holder;
}
