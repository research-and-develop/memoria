'use client';

import { useState } from 'react';

import { Button } from '@repo/ui/button';
import { Progress } from '@repo/ui/progress';
import { Caption, Text } from '@repo/ui/typography';

const INCLUDED = 50;

/** The progress bar: an upload's percentage, and favourites against a number included (live, past it too). */
export function ProgressDemo() {
  const [picked, setPicked] = useState(12);
  const over = picked - INCLUDED;

  return (
    <div className="flex max-w-md flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Text size="body-sm" weight="semibold" id="design-progress-upload">
          Upload · 35%
        </Text>
        <Progress aria-labelledby="design-progress-upload" value={35} max={100} valueText="35%" />
      </div>

      <div className="flex flex-col gap-2">
        <Text size="body-sm" weight="semibold" id="design-progress-favourites">
          Favourites · {picked} of {INCLUDED} included
        </Text>
        <Progress aria-labelledby="design-progress-favourites" value={picked} max={INCLUDED} valueText={`${picked} of ${INCLUDED} included${over > 0 ? `, ${over} over` : ''}`} />
        <Caption className={over > 0 ? 'text-alert' : undefined}>{over > 0 ? `${over} over the ${INCLUDED} included` : over === 0 ? 'Exactly your 50' : `${-over} left to choose`}</Caption>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => setPicked((n) => Math.max(0, n - 5))}>
            −5
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setPicked((n) => n + 5)}>
            +5
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setPicked(INCLUDED + 3)}>
            Go over
          </Button>
        </div>
      </div>

      <Caption>With no number included the bar is not drawn (no max): the count shows as text only.</Caption>
    </div>
  );
}
