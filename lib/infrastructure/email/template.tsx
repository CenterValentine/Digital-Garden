/**
 * The one email layout. Every DG email is a heading, a few paragraphs, an
 * optional button and an optional footnote — so one component with props
 * covers them all, and each email is a plain data object (see compose.ts).
 */

import {
  Body,
  Button,
  Container,
  Head,
  Hr,
  Html,
  Link,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import { render } from "@react-email/render";

export interface EmailContent {
  /** Inbox preview line (shown after the subject in most clients). */
  preview: string;
  heading: string;
  paragraphs: string[];
  action?: { label: string; url: string };
  /** Small print under the button, e.g. "This link expires in 1 hour." */
  footnote?: string;
  /** Present for mail the recipient can opt out of. */
  unsubscribeUrl?: string;
}

const colors = {
  page: "#f4f4f5",
  card: "#ffffff",
  text: "#18181b",
  muted: "#71717a",
  accent: "#2f6f4f",
  rule: "#e4e4e7",
};

function DigitalGardenEmail({ content }: { content: EmailContent }) {
  return (
    <Html lang="en">
      <Head />
      <Preview>{content.preview}</Preview>
      <Body style={{ background: colors.page, fontFamily: "-apple-system, Segoe UI, Helvetica, Arial, sans-serif", margin: 0, padding: "24px 0" }}>
        <Container style={{ background: colors.card, borderRadius: 8, maxWidth: 520, padding: "32px 28px" }}>
          <Text style={{ color: colors.accent, fontSize: 13, fontWeight: 600, letterSpacing: 0.4, margin: "0 0 16px" }}>
            DIGITAL GARDEN
          </Text>
          <Text style={{ color: colors.text, fontSize: 20, fontWeight: 600, lineHeight: "28px", margin: "0 0 16px" }}>
            {content.heading}
          </Text>
          {content.paragraphs.map((paragraph, index) => (
            <Text key={index} style={{ color: colors.text, fontSize: 15, lineHeight: "24px", margin: "0 0 12px", whiteSpace: "pre-line" }}>
              {paragraph}
            </Text>
          ))}
          {content.action && (
            <Section style={{ margin: "24px 0" }}>
              <Button
                href={content.action.url}
                style={{ background: colors.accent, borderRadius: 6, color: "#ffffff", fontSize: 15, fontWeight: 600, padding: "12px 20px" }}
              >
                {content.action.label}
              </Button>
            </Section>
          )}
          {content.footnote && (
            <Text style={{ color: colors.muted, fontSize: 13, lineHeight: "20px", margin: "0 0 12px" }}>
              {content.footnote}
            </Text>
          )}
          {content.unsubscribeUrl && (
            <>
              <Hr style={{ borderColor: colors.rule, margin: "24px 0 12px" }} />
              <Text style={{ color: colors.muted, fontSize: 12, lineHeight: "18px", margin: 0 }}>
                <Link href={content.unsubscribeUrl} style={{ color: colors.muted }}>
                  Unsubscribe
                </Link>{" "}
                from emails like this one.
              </Text>
            </>
          )}
        </Container>
      </Body>
    </Html>
  );
}

export async function renderEmail(content: EmailContent): Promise<{ html: string; text: string }> {
  const element = <DigitalGardenEmail content={content} />;
  const [html, text] = await Promise.all([
    render(element),
    render(element, { plainText: true }),
  ]);
  return { html, text };
}
