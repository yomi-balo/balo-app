import { createElement, type ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { render } from '@react-email/render';
import {
  AttachmentTile,
  EmailShell,
  FactRows,
  Greeting,
  Lead,
  MeetingBlock,
  Notice,
  Paragraph,
  PrimaryButton,
  RichTextNotice,
  SecondaryButton,
  SmallNote,
  SummaryBox,
  Title,
  emailColors,
  noticeTones,
  type FactRowsProps,
  type NoticeTone,
} from './email-kit.js';

const BASE_URL = 'https://app.example.test';

async function renderShell(
  children: ReactElement,
  props: { supportPrefix?: string; supportLine?: string } = {}
): Promise<string> {
  const html = await render(
    createElement(EmailShell, {
      previewText: 'Preview line',
      baseUrl: BASE_URL,
      children,
      ...props,
    })
  );
  return html.replaceAll('<!-- -->', '');
}

describe('EmailShell', () => {
  it('sets the off-white page colour on the body and on the full-width wrapper', async () => {
    const html = await renderShell(createElement(Title, null, 'Hello'));

    expect(html).toMatch(/<body[^>]*background-color:#F1F5F9/);
    expect(html).toMatch(/<table[^>]*style="background-color:#F1F5F9;width:100%"/);
  });

  it('renders the content panel as pure white with a 1px border and no shadow', async () => {
    const html = await renderShell(createElement(Title, null, 'Hello'));

    const panel = /<table[^>]*class="balo-panel"[^>]*>/.exec(html)?.[0] ?? '';
    expect(panel).toContain(`background-color:${emailColors.panel}`);
    expect(panel).toContain(`border:1px solid ${emailColors.border}`);
    expect(panel).not.toContain('box-shadow');
  });

  it('shows the full wordmark from the baseUrl prop at 80x38', async () => {
    const html = await renderShell(createElement(Title, null, 'Hello'));

    const img = /<img[^>]*>/.exec(html)?.[0] ?? '';
    expect(img).toContain(`src="${BASE_URL}/brand/balo-wordmark.png"`);
    expect(img).toContain('width="80"');
    expect(img).toContain('height="38"');
    expect(img).toContain('alt="Balo"');
  });

  it('declares light colour scheme and no gradient anywhere', async () => {
    const html = await renderShell(createElement(Title, null, 'Hello'));

    expect(html).toContain('name="color-scheme" content="light"');
    expect(html).not.toContain('gradient');
  });

  it('puts the preview text, the title and the children in the document', async () => {
    const html = await renderShell(createElement(Title, null, 'Your session is booked'));

    expect(html).toContain('Preview line');
    expect(html).toContain('Your session is booked');
  });

  it('keeps the live footer strings with the default support prefix', async () => {
    const html = await renderShell(createElement(Title, null, 'Hello'));

    expect(html).toContain('Questions?');
    expect(html).toMatch(/Reply to this email or reach us at/);
    expect(html).toContain('href="mailto:support@getbalo.com"');
    expect(html).toContain(
      `© ${new Date().getFullYear()} Balo Technologies Pty Ltd · Melbourne, Australia`
    );
    expect(html).toContain(`href="${BASE_URL}/legal/privacy"`);
    expect(html).toContain(`href="${BASE_URL}/legal/terms"`);
  });

  it('separates the legal links with three non-breaking spaces', async () => {
    const html = await renderShell(createElement(Title, null, 'Hello'));

    expect(html).toMatch(/Privacy Policy<\/a>\u00A0{3}<a[^>]*>Terms of Service/);
  });

  it('uses a custom support prefix in place of the default', async () => {
    const html = await renderShell(createElement(Title, null, 'Hello'), {
      supportPrefix: 'Need a hand reconnecting?',
    });

    expect(html).toContain('Need a hand reconnecting?');
    expect(html).not.toContain('Questions?');
  });

  it('carries the phone media query that stacks fact cells', async () => {
    const html = await renderShell(createElement(Title, null, 'Hello'));

    expect(html).toContain('max-width: 480px');
    expect(html).toMatch(/\.balo-fact-label \{[^}]*display: block !important/);
    expect(html).toMatch(/\.balo-fact-value \{[^}]*display: block !important/);
  });
});

describe('text blocks', () => {
  it('renders Title as an h1, Lead, Greeting, Paragraph and SmallNote with their copy', async () => {
    const html = await renderShell(
      createElement(
        'div',
        null,
        createElement(Title, null, 'The title'),
        createElement(Lead, null, 'The lead'),
        createElement(Greeting, { firstName: 'Dana' }),
        createElement(Paragraph, null, 'The paragraph'),
        createElement(SmallNote, null, 'The small note')
      )
    );

    expect(html).toMatch(/<h1[^>]*>The title<\/h1>/);
    expect(html).toContain('The lead');
    expect(html).toContain('Hi Dana,');
    expect(html).toContain('The paragraph');
    expect(html).toContain('The small note');
  });
});

describe('FactRows', () => {
  const twoRows: FactRowsProps = {
    rows: [
      { label: 'Session', value: 'Consultation with Charles' },
      { label: 'Scheduled', value: '19 November 2026' },
    ],
  };

  it('columns layout renders label and value cells carrying the stacking classes', async () => {
    const html = await renderShell(createElement(FactRows, twoRows));

    expect(html).toContain('class="balo-fact-label"');
    expect(html).toContain('class="balo-fact-value"');
    expect(html).toContain('Consultation with Charles');
    expect(html).toContain('19 November 2026');
  });

  it('draws a divider above every row but the first', async () => {
    const html = await renderShell(createElement(FactRows, twoRows));

    expect(html.match(/border-top:1px solid #E1E7EF/g)).toHaveLength(2);
  });

  it('stacked layout puts label and value in one cell with no fact classes', async () => {
    const html = await renderShell(
      createElement(FactRows, {
        layout: 'stacked',
        rows: [{ label: 'Your project', value: 'IRM Phase 1' }],
      })
    );

    expect(html).toContain('Your project');
    expect(html).toContain('IRM Phase 1');
    expect(html).not.toContain('class="balo-fact-label"');
    expect(html).not.toContain('class="balo-fact-value"');
  });

  it('renders details as muted lines under the value in both layouts', async () => {
    const detailed = { label: 'Request', value: 'Project', details: ['From Acme', 'A summary'] };
    const stacked = await renderShell(
      createElement(FactRows, { layout: 'stacked', rows: [detailed] })
    );
    const columns = await renderShell(
      createElement(FactRows, { rows: [detailed, { label: 'Other', value: 'Value' }] })
    );

    expect(stacked).toContain('From Acme');
    expect(stacked).toContain('A summary');
    expect(columns).toContain('From Acme');
    expect(columns).toContain('A summary');
  });

  it('rejects a lone fact in columns layout at the type level', () => {
    // @ts-expect-error a single row needs layout="stacked"
    const lone: FactRowsProps = { rows: [{ label: 'One', value: 'Only' }] };

    expect(lone.rows).toHaveLength(1);
  });
});

describe('MeetingBlock', () => {
  const parts = {
    monthYear: 'Nov 2026',
    day: '19',
    weekday: 'Thursday',
    time: '10:30–11:30',
    zone: 'Melbourne time',
  };

  it('renders the date tile, time, zone and the default venue', async () => {
    const html = await renderShell(createElement(MeetingBlock, parts));

    expect(html).toContain('Nov 2026');
    expect(html).toContain('>19<');
    expect(html).toContain('Thursday');
    expect(html).toContain('10:30–11:30');
    expect(html).toContain('Melbourne time');
    expect(html).toContain('Video call in Balo');
  });

  it('uses a supplied venue instead of the default', async () => {
    const html = await renderShell(createElement(MeetingBlock, { ...parts, venue: 'Level 3' }));

    expect(html).toContain('Level 3');
    expect(html).not.toContain('Video call in Balo');
  });
});

describe('Notice', () => {
  const tones = Object.keys(noticeTones) as NoticeTone[];

  it.each(tones)('paints the %s tone background, border and heading colour', async (tone) => {
    const html = await renderShell(
      createElement(Notice, { tone, heading: 'Heads up', children: 'Notice body' })
    );

    const palette = noticeTones[tone];
    expect(html).toContain(
      `padding:14px 16px;background-color:${palette.bg};border:1px solid ${palette.border}"><tbody><tr><td>`
    );
    expect(html).toMatch(new RegExp(`<p style="[^"]*color:${palette.heading}[^"]*">Heads up</p>`));
    expect(html).toContain('Heads up');
    expect(html).toContain('Notice body');
  });

  it('defaults to the neutral tone and omits the heading when none is given', async () => {
    const html = await renderShell(createElement(Notice, null, 'Plain notice'));

    expect(html).toContain('Plain notice');
    expect(html).toContain(
      `background-color:${noticeTones.neutral.bg};border:1px solid ${noticeTones.neutral.border}"><tbody><tr><td>`
    );
    expect(html).not.toContain('margin:0 0 2px');
  });

  it('renders the body in a block that is not a paragraph, so block children stay valid', async () => {
    const html = await renderShell(
      createElement(
        Notice,
        null,
        createElement('p', null, 'First paragraph'),
        createElement('p', null, 'Second paragraph')
      )
    );

    expect(html).toMatch(/<div style="[^"]*margin:0[^"]*"><p>First paragraph<\/p>/);
    expect(html).not.toMatch(/<p[^>]*><p>/);
  });
});

describe('plain-text output', () => {
  async function renderText(children: ReactElement): Promise<string[]> {
    const text = await render(
      createElement(EmailShell, { previewText: 'Preview', baseUrl: BASE_URL, children }),
      { plainText: true }
    );
    return text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '');
  }

  it('puts each date-tile part and the time lines on their own line', async () => {
    const lines = await renderText(
      createElement(MeetingBlock, {
        monthYear: 'Dec 2026',
        day: '3',
        weekday: 'Thursday',
        time: '09:00–10:00',
        zone: 'Melbourne time',
      })
    );

    for (const part of ['Dec 2026', '3', 'Thursday', '09:00–10:00', 'Melbourne time']) {
      expect(lines, part).toContain(part);
    }
  });

  it('keeps a columns fact row label and value apart', async () => {
    const lines = await renderText(
      createElement(FactRows, {
        rows: [
          { label: 'Expert', value: 'Sam Lee', details: ['Acme Consulting'] },
          { label: 'Session', value: 'Intro call' },
        ],
      })
    );

    for (const part of ['Expert', 'Sam Lee', 'Acme Consulting', 'Session', 'Intro call']) {
      expect(lines, part).toContain(part);
    }
  });
});

describe('buttons', () => {
  it('PrimaryButton is solid primary, full width, linking to href', async () => {
    const html = await renderShell(
      createElement(PrimaryButton, { href: `${BASE_URL}/billing`, children: 'View billing' })
    );

    const anchor =
      /<a[^>]*href="https:\/\/app\.example\.test\/billing"[^>]*>/.exec(html)?.[0] ?? '';
    expect(anchor).toContain(`background-color:${emailColors.primary}`);
    expect(anchor).toContain('width:100%');
    expect(html).toContain('View billing');
  });

  it('SecondaryButton is outlined on the panel colour', async () => {
    const html = await renderShell(
      createElement(SecondaryButton, { href: `${BASE_URL}/add`, children: 'Add to calendar' })
    );

    const anchor = /<a[^>]*href="https:\/\/app\.example\.test\/add"[^>]*>/.exec(html)?.[0] ?? '';
    expect(anchor).toContain(`background-color:${emailColors.panel}`);
    expect(anchor).toContain(`border:1px solid ${emailColors.border}`);
    expect(html).toContain('Add to calendar');
  });
});

describe('EmailShell supportLine', () => {
  it('replaces the whole support sentence, including the support address link', async () => {
    const html = await renderShell(createElement(Title, null, 'Hello'), {
      supportLine: 'Questions? Reply to this email. It goes to Jordan.',
      supportPrefix: 'Ignored prefix',
    });

    expect(html).toContain('Questions? Reply to this email. It goes to Jordan.');
    expect(html).not.toContain('Ignored prefix');
    expect(html).not.toContain('mailto:support@getbalo.com');
    expect(html).not.toMatch(/reach us at/);
    expect(html).toContain(`href="${BASE_URL}/legal/privacy"`);
  });
});

describe('SummaryBox', () => {
  it('shades the heading row and stacks each label above its value', async () => {
    const html = await renderShell(
      createElement(SummaryBox, {
        heading: { label: 'Proposal summary', value: 'CPQ rollout' },
        rows: [
          { label: 'Total', value: '$10,000, fixed price' },
          { label: 'Payment', value: 'Due in full' },
        ],
      })
    );

    for (const text of ['Proposal summary', 'CPQ rollout', 'Total', '$10,000, fixed price']) {
      expect(html).toContain(text);
    }
    expect(html.indexOf('Proposal summary')).toBeLessThan(html.indexOf('Total'));
    expect(html.indexOf('Total')).toBeLessThan(html.indexOf('Payment'));
    expect(html).toContain(`background-color:${emailColors.page}`);
    expect((html.match(/border-top:1px solid/g) ?? []).length).toBe(2);
  });
});

describe('AttachmentTile', () => {
  it('shows the PDF mark, title, file name and hint', async () => {
    const html = await renderShell(
      createElement(AttachmentTile, {
        title: 'The full proposal is attached',
        fileName: 'proposal.pdf',
        body: 'Review it on Balo.',
      })
    );

    expect(html).toContain('>PDF<');
    expect(html).toContain('The full proposal is attached');
    expect(html).toContain('proposal.pdf');
    expect(html).toContain('Review it on Balo.');
  });
});

describe('RichTextNotice', () => {
  it('renders the heading and the sanitised html body as markup, in the neutral tone', async () => {
    const html = await renderShell(
      createElement(RichTextNotice, {
        heading: 'A note from Jordan',
        html: '<p>Hello <strong>there</strong></p>',
      })
    );

    expect(html).toContain('A note from Jordan');
    expect(html).toContain('<strong>there</strong>');
    expect(html).toContain(`background-color:${noticeTones.neutral.bg}`);
  });

  it('re-sanitises the html: no script, javascript: href or event handler reaches the markup', async () => {
    const html = await renderShell(
      createElement(RichTextNotice, {
        heading: 'A note',
        html: '<p onclick="x()">Hi</p><script>alert(1)</script><a href="javascript:alert(1)">go</a><img src=x onerror=y()>',
      })
    );

    expect(html).toContain('Hi');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('alert(1)');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('<img src=x');
  });
});
