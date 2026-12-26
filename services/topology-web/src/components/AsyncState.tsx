import {
  Body1,
  Button,
  Card,
  MessageBar,
  MessageBarBody,
  MessageBarTitle,
  Skeleton,
  SkeletonItem,
  Title3,
} from '@fluentui/react-components';
import { ArrowClockwiseRegular, BoxRegular } from '@fluentui/react-icons';
import type { ReactNode } from 'react';
import type { RequestStatus } from '../hooks/useAsyncData';

interface AsyncStateProps {
  status: RequestStatus;
  error?: Error;
  retry: () => void;
  isEmpty: boolean;
  emptyTitle: string;
  emptyDescription: string;
  emptyAction?: ReactNode;
  children: ReactNode;
}

export function AsyncState({
  status,
  error,
  retry,
  isEmpty,
  emptyTitle,
  emptyDescription,
  emptyAction,
  children,
}: AsyncStateProps): ReactNode {
  if (status === 'loading') {
    return (
      <section className="loading-stack" aria-label="Loading topology data" aria-busy="true">
        <Skeleton>
          <SkeletonItem size={24} />
          <SkeletonItem size={16} />
          <SkeletonItem size={64} />
        </Skeleton>
      </section>
    );
  }

  if (status === 'error') {
    return (
      <MessageBar intent="error">
        <MessageBarBody>
          <MessageBarTitle>Could not load local topology</MessageBarTitle>
          {error?.message ?? 'The local collector could not be reached.'}
        </MessageBarBody>
        <Button appearance="primary" icon={<ArrowClockwiseRegular />} onClick={retry}>
          Retry topology request
        </Button>
      </MessageBar>
    );
  }

  if (isEmpty) {
    return (
      <Card className="empty-state">
        <BoxRegular className="empty-state__icon" />
        <Title3>{emptyTitle}</Title3>
        <Body1>{emptyDescription}</Body1>
        {emptyAction}
      </Card>
    );
  }

  return children;
}
