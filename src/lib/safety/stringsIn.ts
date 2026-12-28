/** Every string anywhere inside a value, so the safety checks also read text sent in the wrong shape. No recursion: the input is untrusted. */
export function stringsIn(value: unknown): string[] {
  const found: string[] = [];
  const todo: unknown[] = [value];
  while (todo.length) {
    const next = todo.pop();
    if (typeof next === 'string') found.push(next);
    else if (next && typeof next === 'object') todo.push(...Object.values(next).reverse());
  }
  return found;
}
