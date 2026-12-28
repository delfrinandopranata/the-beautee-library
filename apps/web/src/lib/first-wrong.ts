/**
 * After a form was refused: once the messages are drawn, moves to the first place that has one, where it is read out.
 * A group has no field of its own, so its first control takes the focus.
 */
export function firstWrong(form: Element): void {
  requestAnimationFrame(() => {
    const place = form.querySelector<HTMLElement>('[data-needed], [aria-invalid=true]');
    const field = place?.hasAttribute('data-needed') ? place.querySelector<HTMLElement>('input:not([tabindex="-1"]), textarea, select, button:not([disabled])') : place;
    field?.focus();
  });
}
