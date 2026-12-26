import { Body1, Subtitle1 } from '@fluentui/react-components';
import type { ReactNode } from 'react';

interface SectionHeadingProps {
  icon: ReactNode;
  title: string;
  description?: string;
  trailing?: ReactNode;
}

export function SectionHeading({ icon, title, description, trailing }: SectionHeadingProps): ReactNode {
  return (
    <div className="section-heading">
      <div className="section-heading__title">
        <span className="section-heading__icon">{icon}</span>
        <div>
          <Subtitle1>{title}</Subtitle1>
          {description && <Body1>{description}</Body1>}
        </div>
      </div>
      {trailing}
    </div>
  );
}
