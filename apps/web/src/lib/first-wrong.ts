/** After a form was refused: once the messages are drawn, moves to the first field that has one, where it is read out. */
export function firstWrong(form: Element): void {
  requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid=true]')?.focus());
}
