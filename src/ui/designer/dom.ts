type Child = Node | string | null | undefined | false;

type Props = Record<string, string | number | boolean | EventListener | undefined>;

/**
 * Creates an element. Props starting with "on" are event listeners, `class`
 * and other strings become attributes, and booleans toggle the attribute.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (typeof value === "function") {
      element.addEventListener(name.slice(2).toLowerCase(), value);
    } else if (value === true) {
      element.setAttribute(name, "");
    } else {
      element.setAttribute(name, String(value));
    }
  }
  element.append(...children.filter((child): child is Node | string => Boolean(child)));
  return element;
}

/** Shows or hides an element without removing it, so inputs keep their focus. */
export function show(element: HTMLElement, visible: boolean): void {
  element.hidden = !visible;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
