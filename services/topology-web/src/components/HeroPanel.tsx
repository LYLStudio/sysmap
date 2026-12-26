import { Body1, Button, Card, Title1 } from '@fluentui/react-components';
import { ArrowRightRegular, DataUsageRegular, DocumentRegular } from '@fluentui/react-icons';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

interface HeroPanelProps {
  eyebrow: string;
  title: string;
  description: string;
  primaryAction: string;
  secondaryAction: string;
  onPrimaryAction?: () => void;
  onSecondaryAction?: () => void;
}

export function HeroPanel({
  eyebrow,
  title,
  description,
  primaryAction,
  secondaryAction,
  onPrimaryAction,
  onSecondaryAction,
}: HeroPanelProps): ReactNode {
  const navigate = useNavigate();
  return (
    <Card className="hero-panel" appearance="filled-alternative">
      <svg className="hero-panel__mesh" aria-hidden="true" viewBox="0 0 800 400" preserveAspectRatio="none">
        <defs>
          <radialGradient id="hero-accent" cx="0%" cy="0%" r="80%">
            <stop offset="0%" stopColor="var(--brand-accent)" stopOpacity="0.55" />
            <stop offset="100%" stopColor="var(--brand-accent)" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="hero-primary" cx="100%" cy="100%" r="80%">
            <stop offset="0%" stopColor="var(--brand-primary)" stopOpacity="0.55" />
            <stop offset="100%" stopColor="var(--brand-primary)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="800" height="400" fill="url(#hero-accent)" />
        <rect width="800" height="400" fill="url(#hero-primary)" />
      </svg>
      <div className="hero-panel__content">
        <span className="hero-eyebrow"><span />{eyebrow}</span>
        <Title1>{title}</Title1>
        <Body1>{description}</Body1>
        <div className="hero-panel__actions">
          <Button
            appearance="primary"
            icon={<DataUsageRegular />}
            onClick={onPrimaryAction ?? (() => navigate('/explorer'))}
          >
            {primaryAction}
          </Button>
          <Button
            appearance="subtle"
            icon={<DocumentRegular />}
            onClick={onSecondaryAction ?? (() => navigate('/snapshots'))}
          >
            {secondaryAction}<ArrowRightRegular />
          </Button>
        </div>
      </div>
    </Card>
  );
}
