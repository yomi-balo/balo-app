'use client';

import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import type { ContactTopic } from '@balo/shared/contact';
import type { MarketingPageContactOutcome } from '@/lib/analytics';
import {
  contactFieldErrors,
  contactMessageSchema,
  type ContactField,
  type ContactFieldErrors,
  type ContactMessageResult,
} from '@/lib/contact/contact-message-schema';
import { useMarketingPageTracking } from '@/components/marketing/use-marketing-page-tracking';
import { submitContactMessage } from '../_actions/submit-contact-message';
import { ContactFieldControl } from './contact-field';
import { FEEDBACK_COPY, FORM_COPY, TOPIC_PLACEHOLDERS } from './copy';
import { TopicRadioGroup } from './topic-radio-group';

interface FormValues {
  topic: ContactTopic;
  name: string;
  email: string;
  company: string;
  message: string;
  bot_trap: string;
}

const INITIAL_VALUES: FormValues = {
  topic: 'help',
  name: '',
  email: '',
  company: '',
  message: '',
  bot_trap: '',
};

interface SentTo {
  readonly name: string;
  readonly email: string;
}

function outcomeOf(result: ContactMessageResult): MarketingPageContactOutcome {
  if (result.ok) return 'sent';
  return result.error === 'rate_limited' ? 'rate_limited' : 'error';
}

function feedbackFor(result: ContactMessageResult): string | null {
  if (result.ok) return null;
  return result.error === 'rate_limited' ? FEEDBACK_COPY.rateLimited : FEEDBACK_COPY.failed;
}

/** A thrown action (offline, a deploy mid-flight) reads the same as a refusal to the visitor. */
async function submit(values: FormValues): Promise<ContactMessageResult> {
  try {
    return await submitContactMessage(values);
  } catch (error) {
    Sentry.captureException(error);
    return { ok: false, error: 'failed' };
  }
}

function SentPanel({ sentTo }: Readonly<{ sentTo: SentTo }>): React.JSX.Element {
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <div className="mk4-ct-sent ph-no-capture">
      <h2 ref={headingRef} tabIndex={-1} className="mk4-ct-sent-title">
        {FEEDBACK_COPY.successTitle(sentTo.name)}
      </h2>
      <p className="mk4-ct-sent-body">
        {FEEDBACK_COPY.successBody} {sentTo.email}.
      </p>
    </div>
  );
}

/**
 * BAL-717 — the public contact form. Controlled fields, client validation with the same schema the
 * action re-checks, one server call inside a transition. Typed values survive every error; the
 * success panel replaces the form and takes focus (and is kept out of session replay).
 *
 * Analytics go through `useMarketingPageTracking('contact')` only and carry the topic key and
 * outcome — never anything the visitor typed.
 */
export function ContactForm(): React.JSX.Element {
  const tracking = useMarketingPageTracking('contact');
  const formRef = useRef<HTMLFormElement>(null);
  const [values, setValues] = useState<FormValues>(INITIAL_VALUES);
  const [errors, setErrors] = useState<ContactFieldErrors>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<SentTo | null>(null);
  const focusFirstError = useRef(false);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    if (!focusFirstError.current) return;
    focusFirstError.current = false;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  const showErrors = useCallback((next: ContactFieldErrors) => {
    focusFirstError.current = Object.keys(next).length > 0;
    setErrors(next);
  }, []);

  const handleTopicChange = useCallback(
    (topic: ContactTopic) => {
      if (topic === values.topic) return;
      setValues((current) => ({ ...current, topic }));
      tracking.contactTopicSelected(topic);
    },
    [values.topic, tracking]
  );

  const handleFieldChange = useCallback((field: ContactField, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      if (current[field] === undefined) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }, []);

  const handleHoneypotChange = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    setValues((current) => ({ ...current, bot_trap: event.target.value }));
  }, []);

  const handleSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (isPending) return;
      setFeedback(null);

      const parsed = contactMessageSchema.safeParse(values);
      if (!parsed.success) {
        showErrors(contactFieldErrors(parsed.error));
        return;
      }
      setErrors({});
      const { name, email } = parsed.data;

      startTransition(async () => {
        const result = await submit(values);
        tracking.contactSubmitted(values.topic, outcomeOf(result));
        if (result.ok) {
          setSentTo({ name, email });
          toast.success(FEEDBACK_COPY.successToast);
          return;
        }
        if (result.fieldErrors !== undefined) showErrors(result.fieldErrors);
        const message = feedbackFor(result);
        setFeedback(message);
        if (message !== null) toast.error(message);
      });
    },
    [isPending, values, tracking, showErrors]
  );

  const handleSubmitClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      if (isPending) event.preventDefault();
    },
    [isPending]
  );

  if (sentTo !== null) {
    return (
      <div className="mk4-ct-card">
        <SentPanel sentTo={sentTo} />
      </div>
    );
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} noValidate className="mk4-ct-card">
      <TopicRadioGroup value={values.topic} onChange={handleTopicChange} />
      <div className="mk4-ct-row">
        <ContactFieldControl
          field="name"
          label={FORM_COPY.name}
          autoComplete="name"
          value={values.name}
          error={errors.name}
          onChange={handleFieldChange}
        />
        <ContactFieldControl
          field="email"
          label={FORM_COPY.email}
          type="email"
          autoComplete="email"
          value={values.email}
          error={errors.email}
          onChange={handleFieldChange}
        />
      </div>
      <ContactFieldControl
        field="company"
        label={FORM_COPY.company}
        hint={FORM_COPY.companyOptional}
        autoComplete="organization"
        value={values.company}
        error={errors.company}
        onChange={handleFieldChange}
      />
      <ContactFieldControl
        field="message"
        label={FORM_COPY.message}
        multiline
        placeholder={TOPIC_PLACEHOLDERS[values.topic]}
        value={values.message}
        error={errors.message}
        onChange={handleFieldChange}
      />
      {values.topic === 'expert' ? (
        <p className="mk4-ct-apply">
          {FORM_COPY.expertHintLead}{' '}
          <Link href="/expert/apply" className="mk4-ct-apply-link">
            {FORM_COPY.expertHintLink}
          </Link>
        </p>
      ) : null}
      <div className="mk4-ct-hp" aria-hidden="true">
        <label htmlFor="contact-bot-trap">Website</label>
        <input
          id="contact-bot-trap"
          type="text"
          name="bot_trap"
          tabIndex={-1}
          autoComplete="off"
          value={values.bot_trap}
          onChange={handleHoneypotChange}
        />
      </div>
      {feedback === null ? null : (
        <p role="alert" className="mk4-ct-alert">
          {feedback}
        </p>
      )}
      <button
        type="submit"
        className="mk4-btn mk4-btn-primary mk4-ct-submit"
        aria-disabled={isPending}
        aria-busy={isPending}
        onClick={handleSubmitClick}
      >
        {isPending ? FORM_COPY.submitting : FORM_COPY.submit}
      </button>
      <p className="mk4-ct-privacy">
        {FORM_COPY.privacyLead}{' '}
        <Link href="/privacy" className="mk4-ct-privacy-link">
          {FORM_COPY.privacyLink}
        </Link>
        .
      </p>
    </form>
  );
}
