import { useState } from 'react';
import { toast } from '../../ui/toast.tsx';
import { isIOS } from '../push/push.ts';

// Set when someone on a computer or Android chooses to carry on in the browser (this tab only).
const BROWSER_OK = 'verdict-browser-ok';
export const browserAllowed = () => sessionStorage.getItem(BROWSER_OK) === '1';

// In-app browsers (Instagram, Facebook, LINE…) can't add to the Home Screen.
const inAppBrowser = () => /Instagram|FBAN|FBAV|Line\/|WhatsApp/i.test(navigator.userAgent);

/**
 * Install first: opened in a browser with no space yet, Verdict shows only how to install it.
 * The name, space and pairing happen in the installed app, because the installed app on iPhone
 * doesn't share sign-in with Safari, and setting up in Safari would strand the account there.
 */
export function Install({ onContinue }: { onContinue: () => void }) {
  const [code] = useState(() => new URLSearchParams(location.search).get('code')?.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) ?? '');
  const ios = isIOS();

  async function copy(text: string, done: string) {
    try { await navigator.clipboard.writeText(text); toast(done); }
    catch { toast('Copy failed. Press and hold to copy.'); }
  }

  return (
    <div className="page page-narrow onboarding">
      <div className="brand-mark" aria-hidden>V</div>
      <h1 className="title">Verdict</h1>
      <p className="muted center">Save it. Get a yes or no. Decide.</p>

      {code && (
        <section className="card-section">
          <p>Your pairing code. Copy it now. You’ll paste it in the app.</p>
          <button className="pair-code" onClick={() => copy(code, 'Code copied')} aria-label="Copy pairing code">{code}</button>
          <p className="muted small center">Tap to copy</p>
        </section>
      )}

      {ios && inAppBrowser() ? (
        <section className="card-section">
          <p className="step-no">First, open this in Safari</p>
          <p>This app can’t install Verdict. Tap <strong>⋯</strong> or the share icon, then <strong>Open in Safari</strong>.</p>
          <button className="btn btn-lg" onClick={() => copy(location.href, 'Link copied')}>Copy the link</button>
        </section>
      ) : ios ? (
        <section className="card-section">
          <p className="step-no">Add Verdict to your Home Screen</p>
          <ol className="steps">
            <li>Tap <strong>Share</strong> <ShareGlyph /> in Safari. If you don’t see it, tap <strong>⋯</strong> first.</li>
            <li>Scroll and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
            <li>Open <strong>Verdict</strong> from your Home Screen. You’ll set up there.</li>
          </ol>
          <p className="muted small">Setting up here in Safari won’t carry over to the app, so it starts in the app.</p>
        </section>
      ) : (
        <section className="card-section">
          <p className="step-no">Install Verdict</p>
          <p>Open your browser’s menu and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>, then open Verdict from there.</p>
          <button className="btn-link" onClick={() => { sessionStorage.setItem(BROWSER_OK, '1'); onContinue(); }}>
            Continue in this browser
          </button>
        </section>
      )}
    </div>
  );
}

function ShareGlyph() {
  return (
    <svg className="inline-glyph" viewBox="0 0 24 24" aria-hidden>
      <path d="M12 3v12M8 7l4-4 4 4M6 11v9h12v-9" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
