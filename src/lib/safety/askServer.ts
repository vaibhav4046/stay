/**
 * The server's check (word rules plus Stay's own model) for words the device's rules let through, on paths where the words do not
 * otherwise pass through Stay's server: the standard voice. It can only add the help panel. If it cannot be reached, nothing
 * changes: the device rules have already run.
 */
export async function serverSeesCrisis(text: string): Promise<boolean> {
  // the route takes 4 KB, so a long turn goes in overlapping parts (1,200 characters fit in any script)
  const parts: string[] = [];
  for (let i = 0; i < text.length && parts.length < 12; i += 1000) parts.push(text.slice(i, i + 1200));
  return (await Promise.all(parts.map(ask))).includes(true);
}

async function ask(text: string): Promise<boolean> {
  try {
    const res = await fetch('/api/safety/check', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(4000),
    });
    return res.ok && ((await res.json()) as { verdict?: string }).verdict === 'crisis';
  } catch {
    return false;
  }
}
