import type { ReactNode } from "react";

/** One block of a page, with its heading. Each theme places the heading its own way. */
export function Part({ name, title, children }: { name: string; title: string; children: ReactNode }) {
  return (
    <section className={`pub-part pub-part--${name}`}>
      <h2 className="pub-part-title">
        <span>{title}</span>
      </h2>
      <div className="pub-part-body">{children}</div>
    </section>
  );
}
