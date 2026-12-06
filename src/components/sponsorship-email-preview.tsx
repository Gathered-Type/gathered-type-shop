"use client";
import type { SponsorshipEmailPreview as Preview } from "@/domain/sponsorship-emails";
export function SponsorshipEmailPreview({ preview }: { preview: Preview }) {
  const html = preview.html
    .replaceAll("<a ", '<a tabindex="-1" aria-disabled="true" ')
    .replace(
      "</head>",
      "<style>a{pointer-events:none!important}</style></head>",
    );
  return (
    <section className="sponsorship-email-preview" aria-label="Email preview">
      <h3>
        {preview.example ? "Example email preview" : "Email to the requester"}
      </h3>
      <dl className="email-preview-details">
        <div>
          <dt>To</dt>
          <dd>{preview.recipient}</dd>
        </div>
        <div>
          <dt>Language</dt>
          <dd>{preview.locale === "km" ? "Khmer" : "English"}</dd>
        </div>
        <div>
          <dt>Subject</dt>
          <dd>{preview.subject}</dd>
        </div>
        <div>
          <dt>Attachment</dt>
          <dd>
            PDF{" "}
            {preview.attachment === "summary"
              ? "order summary"
              : preview.attachment}
          </dd>
        </div>
      </dl>
      <p className="muted">
        {preview.example
          ? "Illustrative request and prices. Previewing does not send email."
          : "Previewing does not send email. The final offer date and the customer's secure link are added when the decision is saved."}
      </p>
      <p className="muted">Scroll inside the preview to read the full email.</p>
      <iframe
        title="Customer email preview"
        sandbox=""
        srcDoc={html}
        className="sponsorship-email-frame"
      />
    </section>
  );
}
