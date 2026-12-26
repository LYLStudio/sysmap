import { Body1, Card, Subtitle1, Title2 } from '@fluentui/react-components';
import type { ReactNode } from 'react';
import { motion } from 'motion/react';

interface MetricCardProps {
  label: string;
  value: string | number;
  supporting: string;
  icon: ReactNode;
}

export function MetricCard({ label, value, supporting, icon }: MetricCardProps): ReactNode {
  return (
    <motion.div className="motion-card" whileHover={{ y: -2 }} transition={{ duration: 0.18 }}>
      <Card className="metric-card">
        <div className="metric-card__label"><span>{icon}</span><Subtitle1>{label}</Subtitle1></div>
        <Title2>{value}</Title2>
        <Body1>{supporting}</Body1>
      </Card>
    </motion.div>
  );
}
