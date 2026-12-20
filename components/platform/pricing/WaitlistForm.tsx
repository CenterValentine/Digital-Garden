"use client";

import { useEffect, useState, type FormEvent } from "react";
import { PLANTING_FOR, hasErrors, validateWaitlist, type PlantingFor } from "@/lib/domain/platform/forms";

/** "Request a place" (pricing mode `waitlist`) → POST /api/platform/waitlist. */
export function WaitlistForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [plantingFor, setPlantingFor] = useState<PlantingFor>(PLANTING_FOR[0]);
  const [note, setNote] = useState("");
  const [website, setWebsite] = useState("");
  const [tried, setTried] = useState(false);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const [serverError, setServerError] = useState<string | null>(null);

  // `/pricing#enroll` (the nav's "Request access"): land on the form, below the fixed nav.
  useEffect(() => {
    if (window.location.hash !== "#enroll") return;
    const t = setTimeout(() => document.getElementById("enroll")?.scrollIntoView({ block: "start" }), 120);
    return () => clearTimeout(t);
  }, []);

  const errors = tried ? validateWaitlist({ name, email, plantingFor, note }) : {};

  async function submit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);
    if (hasErrors(validateWaitlist({ name, email, plantingFor, note }))) {
      setTried(true);
      return;
    }
    setSending(true);
    try {
      const res = await fetch("/api/platform/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, plantingFor, note, website }),
      });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: { message?: string } } | null;
      if (!res.ok || !json?.success) {
        setServerError(json?.error?.message ?? "That didn't go through. Try again in a moment.");
        return;
      }
      setSentTo(email.trim());
    } catch {
      setServerError("We couldn't reach the server. Try again in a moment.");
    } finally {
      setSending(false);
    }
  }

  if (sentTo) {
    return (
      <div className="th-wait-sent" role="status">
        <div className="th-wait-kicker th-wait-kicker-ok">Request received</div>
        <h2 className="th-wait-sent-title">You&apos;re on the list.</h2>
        <p className="th-wait-sent-body">
          We&apos;ll write to <span>{sentTo}</span> when a place opens.
        </p>
        <button
          type="button"
          className="th-contact-again"
          onClick={() => {
            setSentTo("");
            setEmail("");
            setTried(false);
          }}
        >
          Use a different email
        </button>
      </div>
    );
  }

  return (
    <form className="th-wait-form" onSubmit={submit} noValidate>
      <div className="th-wait-kicker">Request a place</div>
      <label className="th-field">
        <span className="th-field-label">Name</span>
        <input className="th-input" name="name" type="text" autoComplete="name" placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={errors.name ? true : undefined} />
        {errors.name ? <span className="th-field-error">{errors.name}</span> : null}
      </label>
      <label className="th-field">
        <span className="th-field-label">Email</span>
        <input className="th-input" name="email" type="email" required autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={errors.email ? true : undefined} />
        {errors.email ? <span className="th-field-error">{errors.email}</span> : null}
      </label>
      <div className="th-field">
        <span className="th-field-label" id="th-planting-label">
          Planting for
        </span>
        <div className="th-wait-uses" role="group" aria-labelledby="th-planting-label">
          {PLANTING_FOR.map((label) => (
            <button key={label} type="button" className="th-pill th-wait-use" aria-pressed={plantingFor === label} onClick={() => setPlantingFor(label)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <label className="th-field">
        <span className="th-field-label">
          What would you grow? <span className="th-wait-optional">Optional</span>
        </span>
        <textarea className="th-input th-wait-note" name="note" rows={3} placeholder="A reading log, a research archive, a team wiki…" value={note} onChange={(e) => setNote(e.target.value)} aria-invalid={errors.note ? true : undefined} />
        {errors.note ? <span className="th-field-error">{errors.note}</span> : null}
      </label>
      <label className="th-hp" aria-hidden="true">
        Website
        <input type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
      </label>
      {serverError ? (
        <p className="th-field-error" role="alert">
          {serverError}
        </p>
      ) : null}
      <button type="submit" className="th-btn th-wait-submit" disabled={sending}>
        {sending ? "Sending…" : "Request access"}
      </button>
      <span className="th-wait-fine">One email when your place opens. Nothing else.</span>
    </form>
  );
}
