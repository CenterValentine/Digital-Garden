/** Words shared by the page parts. */
export const longDate = (date: Date) =>
  date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
export const shortDate = (date: Date) =>
  date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
export const monthAndYear = (date: Date) => date.toLocaleDateString("en-US", { year: "numeric", month: "long" });
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
