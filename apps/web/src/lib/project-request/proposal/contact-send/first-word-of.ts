/** The first word of a display name, for "Send {expert first}'s proposal to {first}". */
export function firstWordOf(name: string): string {
  return name.trim().split(/\s+/, 1)[0] ?? name;
}
