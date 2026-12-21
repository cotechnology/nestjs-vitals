type Child = Node | string | null | false | undefined;

/** Text is always added as a node; nothing that comes from a measurement is interpreted as HTML. */
export function h<Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  attributes: Readonly<Record<string, string | number | boolean | undefined>> = {},
  ...children: readonly Child[]
): HTMLElementTagNameMap[Tag] {
  const element = document.createElement(tag);

  for (const [name, value] of Object.entries(attributes)) {
    if (name === 'style') {
      // The page's content security policy blocks the `style` attribute; the style is set this way.
      element.style.cssText = String(value);
    } else if (value !== undefined && value !== false) {
      element.setAttribute(name === 'className' ? 'class' : name, value === true ? '' : String(value));
    }
  }

  element.append(...present(children));

  return element;
}

/** Of the children written conditionally, the ones that are really there. */
export function present(children: readonly Child[]): (Node | string)[] {
  return children.filter(
    (child): child is Node | string => typeof child === 'string' || child instanceof Node,
  );
}
