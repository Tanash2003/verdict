import { IconArrowsVertical, IconCircleCheck, IconMessage, IconPhotoPlus, IconThumbUp } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { goBack, navigate, useLocation } from '../../ui/router.tsx';
import { useSession } from '../session/session.tsx';
import { shareInvite } from './invite.ts';
import { usePairingCode } from './Pair.tsx';

interface Step { icon: ReactNode; title: string; body: string; extra?: ReactNode }

/**
 * First-run tutorial (design in ux/REVIEW.md, 6 Dec 2026): three screens, different per role.
 * Shown once after the Pair screen; replayed from Settings ("How Verdict works", ?replay=1).
 */
export function Welcome() {
  const { member, partner } = useSession();
  const code = usePairingCode(member.space_id);
  const { search } = useLocation();
  const replay = search.get('replay') === '1';
  const [i, setI] = useState(0);
  const other = partner?.display_name;

  const steps: Step[] = member.role === 'adder' ? [
    { icon: <IconPhotoPlus />, title: 'Add what you’re eyeing',
      body: 'Screenshot products in any shopping app. Then tap + Add on your List to pick them from Photos.' },
    { icon: <IconThumbUp />, title: 'Get a yes or no',
      body: `${other ?? 'Your reviewer'} goes through each one and says yes or no. You’ll get one notification when they’re done.`,
      extra: !partner && (
        <div className="welcome-invite">
          <p>First, send your reviewer your code</p>
          <p className="pair-code">{code ?? '······'}</p>
          <button className="btn btn-lg" onClick={() => void shareInvite(code)}>Share code</button>
        </div>
      ) },
    { icon: <IconCircleCheck />, title: 'Decide',
      body: 'Your List sorts everything into Approved, Pending and Rejected. Mark each one Bought or Drop it.' },
  ] : [
    { icon: <IconArrowsVertical />, title: 'Swipe through',
      body: `Everything ${other ?? 'your partner'} adds shows up in Review. Swipe up for the next one.` },
    { icon: <IconThumbUp />, title: 'Yes or no, in two taps',
      body: 'Tap Yes or No, and add a reason if you like. A reason on its own counts as No.' },
    { icon: <IconMessage />, title: 'Talk it through',
      body: 'Tap Comment on any item to chat about it. You’ll get one notification when new things are waiting.' },
  ];

  const finish = () => (replay ? goBack('/settings') : navigate('/', { replace: true }));
  const step = steps[i];
  const last = i === steps.length - 1;

  return (
    <div className="welcome">
      <div className="welcome-top">
        <button className="btn-link" onClick={finish}>Skip</button>
      </div>
      <div className="welcome-body" key={i}>
        <div className="welcome-icon" aria-hidden>{step.icon}</div>
        <h1 className="title">{step.title}</h1>
        <p className="muted">{step.body}</p>
        {step.extra}
      </div>
      <div className="welcome-foot">
        <div className="dots" aria-label={`Step ${i + 1} of ${steps.length}`}>
          {steps.map((_, k) => <span key={k} className={k === i ? 'on' : ''} />)}
        </div>
        <button className="btn btn-primary btn-lg" onClick={() => (last ? finish() : setI(i + 1))}>
          {last ? 'Start' : 'Next'}
        </button>
      </div>
    </div>
  );
}
