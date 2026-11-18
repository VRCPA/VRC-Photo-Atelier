import { ListBox } from '@heroui/react';
import { timeString, useT } from '../../i18n';
import type { ComicTimeline } from '../../comic/timeline';

export function ComicHistoryPanel({ timeline, onJump }: { timeline: ComicTimeline; onJump: (index: number) => void }) {
  const t = useT();
  return <ListBox className="comic-history-list" aria-label={t('left.history')}
    selectionMode="single" disallowEmptySelection selectedKeys={[String(timeline.index)]}
    onSelectionChange={keys => {
      if (keys === 'all') return;
      const id = [...keys][0];
      if (id !== undefined) onJump(Number(id));
    }}>
    {[...timeline.snapshots].reverse().map(({ action, project }, i) => {
      const index = timeline.snapshots.length - i - 1;
      const label = t(`comic.history.${action}`);
      return <ListBox.Item key={index} id={String(index)} textValue={label} className="comic-history-row" data-future={index > timeline.index || undefined}>
        <span className="comic-revision-number">{index + 1}</span>
        <span className="comic-revision-label">{label}</span>
        <time>{timeString(new Date(project.updatedAt))}</time>
        <ListBox.ItemIndicator />
      </ListBox.Item>;
    })}
  </ListBox>;
}
