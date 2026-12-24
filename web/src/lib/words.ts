/**
 * A case's title with each month kept beside its day ("Nov 3") and each unit beside its number
 * ("Unit 4"), wherever the line they're on ends.
 */
export function keepTogether(title: string): string {
  return title
    .replace(/\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?) (?=\d{1,2}\b)/g, "$1\u00a0")
    .replace(/\b(unit|apt\.?|apartment|suite) (?=\d)/gi, "$1\u00a0");
}
