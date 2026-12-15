"use client";

import { useState, type FormEvent } from "react";
import {
  CONTACT_TOPICS,
  contactTopic,
  hasErrors,
  validateContact,
  type ContactTopicId,
  type FieldErrors,
} from "@/lib/domain/platform/forms";
import { CONTACT_EMAIL } from "./links";

type Phase = "editing" | "sending" | "sent";

/**
 * Contact form (Thinketh Contact.dc.html). The prototype opened a prefilled
 * mailto; this posts to /api/platform/contact and the server sends it.
 * Errors show on submit only, then update as the visitor fixes them.
 */
export function ContactForm({ initialTopic }: { initialTopic: ContactTopicId }) {
  const [topic, setTopic] = useState<ContactTopicId>(initialTopic);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [website, setWebsite] = useState("");
  const [tried, setTried] = useState(false);
  const [phase, setPhase] = useState<Phase>("editing");
  const [serverError, setServerError] = useState<string | null>(null);
  const [sentName, setSentName] = useState("");

  const errors: FieldErrors = tried ? validateContact({ topic, name, email, message }) : {};

  async function submit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);
    if (hasErrors(validateContact({ topic, name, email, message }))) {
      setTried(true);
      return;
    }
    setPhase("sending");
    try {
      const res = await fetch("/api/platform/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic, name, email, message, website }),
      });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: { message?: string } } | null;
      if (!res.ok || !json?.success) {
        setServerError(json?.error?.message ?? `We couldn't send that just now. Write to ${CONTACT_EMAIL} directly.`);
        setPhase("editing");
        return;
      }
      setSentName(name.trim().split(/\s+/)[0] || "friend");
      setPhase("sent");
    } catch {
      setServerError(`We couldn't reach the server. Write to ${CONTACT_EMAIL} directly.`);
      setPhase("editing");
    }
  }

  function writeAnother() {
    setMessage("");
    setTried(false);
    setPhase("editing");
  }

  return (
    <div className="th-contact-card">
      <div className="th-contact-bar">
        <span className="th-contact-bar-label">New message</span>
        <span className="th-contact-bar-to">to {CONTACT_EMAIL}</span>
      </div>

      {phase === "sent" ? (
        <div className="th-contact-sent" role="status">
          <div className="th-contact-sent-kicker">✓ Sent</div>
          <div className="th-contact-sent-title">Thank you, {sentName}.</div>
          <p className="th-contact-sent-body">
            Your message is in the inbox. A person reads every one and replies to {email.trim()}.
          </p>
          <button type="button" className="th-contact-again" onClick={writeAnother}>
            Write another
          </button>
        </div>
      ) : (
        <form className="th-contact-form" onSubmit={submit} noValidate>
          <div className="th-field">
            <span className="th-field-label" id="th-topic-label">
              About
            </span>
            <div className="th-contact-topics" role="group" aria-labelledby="th-topic-label">
              {CONTACT_TOPICS.map((t) => (
                <button key={t.id} type="button" className="th-pill" aria-pressed={t.id === topic} onClick={() => setTopic(t.id)}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="th-contact-pair">
            <label className="th-field">
              <span className="th-field-label">Name</span>
              <input
                className="th-input"
                type="text"
                name="name"
                autoComplete="name"
                placeholder="Your name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-invalid={errors.name ? true : undefined}
              />
              {errors.name ? <span className="th-field-error">{errors.name}</span> : null}
            </label>
            <label className="th-field">
              <span className="th-field-label">Email</span>
              <input
                className="th-input"
                type="email"
                name="email"
                autoComplete="email"
                placeholder="you@domain.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={errors.email ? true : undefined}
              />
              {errors.email ? <span className="th-field-error">{errors.email}</span> : null}
            </label>
          </div>

          <label className="th-field">
            <span className="th-field-label">Message</span>
            <textarea
              className="th-input th-contact-message"
              name="message"
              rows={7}
              placeholder={contactTopic(topic).placeholder}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              aria-invalid={errors.message ? true : undefined}
            />
            {errors.message ? <span className="th-field-error">{errors.message}</span> : null}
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

          <div className="th-contact-send">
            <span className="th-contact-note">We reply from {CONTACT_EMAIL}.</span>
            <button type="submit" className="th-btn" disabled={phase === "sending"}>
              {phase === "sending" ? "Sending…" : "Send message"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
