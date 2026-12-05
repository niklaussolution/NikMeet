'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

export interface ClassOption {
  id: string;
  title: string;
  isActive: boolean;
  /** Whose class it is (shown to admins); null for a class still on the admin side. */
  trainer: string | null;
  /** False while the trainer has not set the class's days and times. */
  scheduled?: boolean;
}

export const classLabel = (c: { title: string; trainer?: string | null; scheduled?: boolean }) =>
  (c.trainer ? `${c.title} · ${c.trainer}` : c.title) + (c.scheduled === false ? ' (schedule not set)' : '');

/**
 * Classes to put people in and to filter by: a trainer's own classes, or every
 * trainer's classes for an admin. `open` leaves out stopped classes.
 */
export function useClassOptions(): { all: ClassOption[]; open: ClassOption[]; reload: () => void } {
  const [all, setAll] = useState<ClassOption[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    api<ClassOption[]>('/participants/classes')
      .then(setAll)
      .catch(() => setAll([]));
  }, [tick]);
  return { all, open: all.filter((c) => c.isActive), reload: () => setTick((t) => t + 1) };
}
