import { useState, type ReactNode } from 'react';
import { toast } from '../../ui/toast.tsx';
import { isIOS } from '../push/push.ts';

// Set when someone on a computer or Android chooses to carry on in the browser (this tab only).
const BROWSER_OK = 'verdict-browser-ok';
export const browserAllowed = () => sessionStorage.getItem(BROWSER_OK) === '1';

type Platform = 'safari' | 'ios_chrome' | 'in_app' | 'android' | 'desktop';

function platform(): Platform {
  // Dev only: /?as=safari|ios_chrome|in_app|android|desktop previews each version in a desktop browser.
  const forced = import.meta.env.DEV ? new URLSearchParams(location.search).get('as') : null;
  if (forced) return forced as Platform;
  const ua = navigator.userAgent;
  if (isIOS()) {
    // Only Safari and Chrome can add Verdict to the Home Screen. Everything else (Firefox, Edge,
    // the Google app, and in-app browsers in Instagram, Gmail, WhatsApp…) gets "Open in Safari".
    if (/CriOS/.test(ua)) return 'ios_chrome';
    const notSafari = !/Safari\//.test(ua)
      || /FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|DuckDuckGo|YaBrowser|Instagram|FBAN|FBAV|Line\/|WhatsApp|Snapchat|LinkedInApp|Twitter|Telegram|Gmail/i.test(ua);
    return notSafari ? 'in_app' : 'safari';
  }
  return /Android/i.test(ua) ? 'android' : 'desktop';
}

/**
 * Install first (CONTRACTS v1.6; design in ux/REVIEW.md "Proposed design: the setup page in Safari").
 * Opened in a browser with no space yet, Verdict shows only how to install it. Naming, the space
 * and pairing happen in the installed app, which on iPhone doesn't share sign-in with Safari.
 * Version A (no code) explains Verdict; version B (/?code=) leads with the invite code.
 */
export function Install({ onContinue }: { onContinue: () => void }) {
  const [code] = useState(() => new URLSearchParams(location.search).get('code')?.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) ?? '');
  const [copied, setCopied] = useState(false);
  const p = platform();
  const invited = code.length === 6;

  async function copyCode() {
    try { await navigator.clipboard.writeText(code); setCopied(true); }
    catch { toast('Copy failed. Press and hold the code to copy it.'); }
  }
  async function copyLink() {
    try { await navigator.clipboard.writeText(location.href); toast('Link copied'); }
    catch { toast('Copy failed. Press and hold the address to copy it.'); }
  }

  const steps: ReactNode = p === 'in_app' ? (
    <>
      <p>This browser can’t add Verdict to your Home Screen.</p>
      <ol className="steps">
        <li>Tap <strong>⋯</strong> or the share icon.</li>
        <li>Tap <strong>Open in Safari</strong> (or Open in browser).</li>
      </ol>
      <button className="btn btn-primary btn-lg" onClick={copyLink}>Copy link</button>
      <p className="muted small">No such option? Copy the link and paste it into Safari.</p>
    </>
  ) : p === 'android' ? (
    <>
      <p>Open your browser’s menu and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>, then open Verdict from there.</p>
      <ContinueLink onContinue={onContinue} />
    </>
  ) : p === 'desktop' ? (
    <>
      <p>Verdict is made for your phone. Open this link on your phone.</p>
      <ContinueLink onContinue={onContinue} />
    </>
  ) : (
    <ol className="steps">
      <li>
        {p === 'ios_chrome'
          ? <>Tap <strong>Share</strong> <ShareGlyph /> at the top right, next to the address.</>
          : <>Tap <strong>Share</strong> <ShareGlyph /> at the bottom of Safari. If you see <strong>⋯</strong>, tap that first.</>}
      </li>
      <li>Tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
      <li>Open <strong>Verdict</strong> from your Home Screen {invited ? 'and paste your code there.' : 'to set up.'}</li>
    </ol>
  );

  const stepsTitle = p === 'in_app' ? 'Open this in Safari'
    : p === 'android' ? 'Install Verdict'
    : p === 'desktop' ? 'Open it on your phone'
    : invited ? 'Then add Verdict to your Home Screen' : 'Add Verdict to your Home Screen';

  return (
    <div className="page page-narrow onboarding install">
      <header className="install-head">
        <div className="brand-mark small" aria-hidden>V</div>
        <h1 className="title">Verdict</h1>
        {!invited && <p className="muted center">Save it. Get a yes or no. Decide.</p>}
      </header>

      {/* In the wrong browser the copied link already carries the code, so one job: get to Safari. */}
      {p === 'in_app' ? null : invited ? (
        <section className="card-section">
          <p className="step-no">You’ve been invited</p>
          <p className="pair-code" aria-label={`Pairing code ${code.split('').join(' ')}`}>{code}</p>
          <button className="btn btn-primary btn-lg" onClick={copyCode}>{copied ? 'Copied ✓' : 'Copy code'}</button>
          <p className="muted small center">You’ll paste it when Verdict opens.</p>
        </section>
      ) : (
        <section className="how">
          <p className="step-no">How it works</p>
          <ol className="how-list">
            <li>Screenshot anything you’re thinking of buying.</li>
            <li>A friend says yes or no.</li>
            <li>You buy it or drop it.</li>
          </ol>
        </section>
      )}

      <section className="card-section">
        <p className="step-no">{stepsTitle}</p>
        {steps}
      </section>

      <p className="muted small center">
        {invited ? 'How it works: screenshot it, get a yes or no, decide.'
          : 'Verdict runs from your Home Screen, so your setup stays saved there.'}
      </p>
    </div>
  );
}

function ContinueLink({ onContinue }: { onContinue: () => void }) {
  return (
    <button className="btn-link" onClick={() => { sessionStorage.setItem(BROWSER_OK, '1'); onContinue(); }}>
      Continue in this browser
    </button>
  );
}

function ShareGlyph() {
  return (
    <svg className="inline-glyph" viewBox="0 0 24 24" aria-hidden>
      <path d="M12 3v12M8 7l4-4 4 4M6 11v9h12v-9" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
